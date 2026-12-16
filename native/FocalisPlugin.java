package studio.customdepth.engine;

import android.content.ContentValues;
import android.content.res.AssetFileDescriptor;
import android.graphics.*;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.exifinterface.media.ExifInterface;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import ai.onnxruntime.*;
import java.io.*;
import java.nio.*;
import java.nio.channels.FileChannel;
import java.util.concurrent.*;

@CapacitorPlugin(name="Focalis")
public class FocalisPlugin extends Plugin {
    private final ExecutorService queue=Executors.newSingleThreadExecutor();
    private BitmapRegionDecoder decoder;
    private StripPng encoder;
    private final Matrix transform=new Matrix(), inverse=new Matrix();
    private int width,height;
    private File cache(String name){return new File(getContext().getCacheDir(),name);}
    private interface Task { JSObject run() throws Exception; }
    private void submit(PluginCall call, Task task){
        queue.execute(()->{
            try { call.resolve(task.run()); }
            catch(Exception|LinkageError|OutOfMemoryError e){ call.reject(e.getMessage()==null?"Device resource unavailable":e.getMessage()); }
        });
    }
    @PluginMethod public void infer(PluginCall call){
        submit(call,()->{
            String name=call.getString("model","");
            if(!name.equals("depth")&&!name.equals("second")&&!name.equals("portrait"))throw new IOException("Unknown model");
            int n=name.equals("portrait")?512:448;
            byte[] bytes=Base64.decode(call.getString("data",""),Base64.DEFAULT);
            if(bytes.length!=n*n*12)throw new IOException("Incorrect tensor size");
            // Map from the APK file descriptor itself. A stream from the asset can
            // already apply its own start offset on recent Android releases.
            try(AssetFileDescriptor file=getContext().getAssets().openFd("public/"+name+".onnx");
                FileInputStream input=new FileInputStream(file.getFileDescriptor())){
                ByteBuffer model=input.getChannel().map(FileChannel.MapMode.READ_ONLY,file.getStartOffset(),file.getLength());
                if(Build.VERSION.SDK_INT>=29 && !Build.HARDWARE.startsWith("ranchu") && !Build.HARDWARE.startsWith("goldfish")){
                    try{return predict(model,n,bytes,true);}
                    catch(OrtException|UnsupportedOperationException ex){model.rewind();}
                }
                return predict(model,n,bytes,false);
            }
        });
    }
    private JSObject predict(ByteBuffer model,int n,byte[] bytes,boolean accelerate)throws OrtException {
        OrtEnvironment env=OrtEnvironment.getEnvironment();
        FloatBuffer floats=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        try(OrtSession.SessionOptions options=new OrtSession.SessionOptions()){
            options.setIntraOpNumThreads(2);
            if(accelerate)options.addNnapi();
            try(OrtSession session=env.createSession(model,options);
                OnnxTensor tensor=OnnxTensor.createTensor(env,floats,new long[]{1,3,n,n});
                OrtSession.Result output=session.run(java.util.Collections.singletonMap(session.getInputNames().iterator().next(),tensor))){
                FloatBuffer values=((OnnxTensor)output.get(0)).getFloatBuffer();
                ByteBuffer result=ByteBuffer.allocate(4*values.remaining()).order(ByteOrder.LITTLE_ENDIAN);
                result.asFloatBuffer().put(values);
                JSObject response=new JSObject();
                response.put("data",Base64.encodeToString(result.array(),Base64.NO_WRAP));
                response.put("backend",accelerate?"NNAPI + CPU":"Native CPU");
                return response;
            }
        }
    }
    @PluginMethod public void openSource(PluginCall call){
        submit(call,()->{
            File source=cache("focalis-source");
            if(decoder!=null)decoder.recycle();
            decoder=BitmapRegionDecoder.newInstance(source.getPath(),false);
            if(decoder==null)throw new IOException("Unsupported image type");
            ExifInterface exif=new ExifInterface(source);
            transform.reset();
            if(exif.isFlipped())transform.postScale(-1,1);
            transform.postRotate(exif.getRotationDegrees());
            RectF rect=new RectF(0,0,decoder.getWidth(),decoder.getHeight());
            transform.mapRect(rect);transform.postTranslate(-rect.left,-rect.top);
            transform.invert(inverse);
            width=Math.round(rect.width());height=Math.round(rect.height());
            if(width>24000||height>24000||(long)width*height>120000000L)throw new IOException("Image exceeds 120 MP or 24,000 pixels per side");
            int sample=1;
            while(Math.max(width,height)/sample>1800)sample*=2;
            JSObject result=read(new Rect(0,0,width,height),sample);
            result.put("width",width);result.put("height",height);
            return result;
        });
    }
    private JSObject read(Rect region,int sample)throws IOException {
        RectF src=new RectF(region);
        inverse.mapRect(src);
        Rect crop=new Rect();src.round(crop);
        BitmapFactory.Options opts=new BitmapFactory.Options();opts.inSampleSize=sample;
        Bitmap raw=decoder.decodeRegion(crop,opts);
        if(raw==null)throw new IOException("Could not read image region");
        Bitmap upright=Bitmap.createBitmap(raw,0,0,raw.getWidth(),raw.getHeight(),transform,false);
        if(raw!=upright)raw.recycle();
        try(ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
            if(!upright.compress(Bitmap.CompressFormat.PNG,100,buffer))throw new IOException("Tile encoding failed");
            JSObject response=new JSObject();response.put("data",Base64.encodeToString(buffer.toByteArray(),Base64.NO_WRAP));return response;
        }finally{upright.recycle();}
    }
    @PluginMethod public void region(PluginCall call){
        submit(call,()->{
            int x=call.getInt("x",0),y=call.getInt("y",0),w=call.getInt("w",0),h=call.getInt("h",0);
            if(decoder==null||x<0||y<0||w<1||h<1||x+w>width||y+h>height||w>2048||h>2048)throw new IOException("Invalid image region");
            return read(new Rect(x,y,x+w,y+h),1);
        });
    }
    private void cancel()throws IOException {
        if(encoder!=null){
            StripPng active=encoder;encoder=null;
            try{active.close();}finally{cache("focalis-stream.png").delete();}
        }
    }
    @PluginMethod public void stream(PluginCall call){
        submit(call,()->{
            String op=call.getString("op","");
            if(op.equals("begin")){
                cancel();
                encoder=new StripPng(new FileOutputStream(cache("focalis-stream.png")),width,height);
            }else if(op.equals("abort"))cancel();
            else if(encoder==null)throw new IOException("No active export");
            else if(op.equals("finish")){
                encoder.finish();encoder.close();encoder=null;
            }else if(op.equals("tile")){
                encoder.append(call.getInt("x"),call.getInt("y"),call.getInt("w"),call.getInt("h"),
                    Base64.decode(call.getString("data",""),Base64.DEFAULT));
            }else throw new IOException("Invalid action");
            return new JSObject();
        });
    }
    @PluginMethod public void gallery(PluginCall call){
        submit(call,()->{
            if(Build.VERSION.SDK_INT<29)throw new IOException("Use Share to save on this Android version");
            String ext=call.getString("ext","");
            if(!ext.matches("jpg|webp|png"))throw new IOException("Unknown format");
            File file=cache(call.getBoolean("streamed",false)?"focalis-stream.png":"focalis-export."+ext);
            ContentValues row=new ContentValues();
            row.put(MediaStore.Images.Media.DISPLAY_NAME,"Focalis-"+System.currentTimeMillis()+"."+ext);
            row.put(MediaStore.Images.Media.MIME_TYPE,"image/"+(ext.equals("jpg")?"jpeg":ext));
            row.put(MediaStore.Images.Media.RELATIVE_PATH,"Pictures/Focalis");
            row.put(MediaStore.Images.Media.IS_PENDING,1);
            android.content.ContentResolver resolver=getContext().getContentResolver();
            Uri uri=resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,row);
            if(uri==null)throw new IOException("Gallery unavailable");
            try{
                try(InputStream input=new FileInputStream(file);OutputStream output=resolver.openOutputStream(uri)){
                    if(output==null)throw new IOException("Cannot write photo");
                    byte[] block=new byte[65536];int n;
                    while((n=input.read(block))!=-1)output.write(block,0,n);
                }
                row.clear();row.put(MediaStore.Images.Media.IS_PENDING,0);
                if(resolver.update(uri,row,null,null)!=1)throw new IOException("Cannot publish photo");
            }catch(Exception e){resolver.delete(uri,null,null);throw e;}
            JSObject result=new JSObject();result.put("uri",uri.toString());return result;
        });
    }
    @Override protected void handleOnDestroy(){
        queue.execute(()->{
            if(decoder!=null)decoder.recycle();
            try{cancel();}catch(IOException ignored){}
            cache("focalis-source").delete();
        });
        queue.shutdown();
        super.handleOnDestroy();
    }
}
