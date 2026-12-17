package studio.customdepth.engine;

import static org.junit.Assert.*;
import android.app.ActivityManager;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.net.Uri;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.InputStream;
import java.util.concurrent.*;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class FocalisDeviceTest {
    private String js(ActivityScenario<MainActivity> activity,String code)throws Exception {
        CompletableFuture<String> result=new CompletableFuture<>();
        activity.onActivity(a->a.getBridge().getWebView().evaluateJavascript(code,result::complete));
        return result.get(15,TimeUnit.SECONDS);
    }
    private void waitFor(ActivityScenario<MainActivity> a,String condition,int seconds)throws Exception {
        long end=SystemClock.elapsedRealtime()+seconds*1000L;
        do{
            if("true".equals(js(a,"Boolean("+condition+")")))return;
            SystemClock.sleep(300);
        }while(SystemClock.elapsedRealtime()<end);
        fail("Timed out at "+condition+" "+js(a,"['status','engine','export-status'].map(id=>document.getElementById(id)?.textContent)"));
    }
    @Test public void photoThroughNativeInferenceAndMediaStore()throws Exception {
        Context context=ApplicationProvider.getApplicationContext();
        ContentResolver resolver=context.getContentResolver();
        try(ActivityScenario<MainActivity> a=ActivityScenario.launch(MainActivity.class)){
            waitFor(a,"document.querySelector('#file')?.onchange",30);
            android.util.Log.i("FocalisTest","Editor initialized");
            js(a,"(()=>{const c=document.createElement('canvas'); c.width=567;c.height=341;"+
                "const g=c.getContext('2d');g.fillStyle='#20374a';g.fillRect(0,0,567,341);"+
                "g.fillStyle='#fa957b';g.fillRect(140,60,210,210);"+
                "c.toBlob(blob=>{const d=new DataTransfer();d.items.add(new File([blob],'focalis-test.png',{type:'image/png'}));"+
                "const f=document.getElementById('file');f.files=d.files;f.dispatchEvent(new Event('change'))})})()");
            waitFor(a,"!document.querySelector('#save').disabled",150);
            String engine=js(a,"document.querySelector('#engine').textContent");
            android.util.Log.i("FocalisTest","Inference "+engine);
            assertTrue(engine,engine.contains("Two depth models")&&!engine.contains("WASM"));
            js(a,"document.querySelector('#save').click();document.querySelector('#format').value='png';document.querySelector('#download').click()");
            waitFor(a,"document.querySelector('#export-status').textContent.includes('Saved to Pictures')",90);
            android.util.Log.i("FocalisTest","Saved to MediaStore");
            Uri photos=MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            try(Cursor rows=resolver.query(photos,new String[]{"_id"},"_display_name LIKE ? AND relative_path = ?",
                new String[]{"Focalis-%.png","Pictures/Focalis/"},"_id DESC")){
                assertNotNull(rows);assertTrue(rows.moveToFirst());
                Uri uri=ContentUris.withAppendedId(photos,rows.getLong(0));
                try(InputStream input=resolver.openInputStream(uri)){
                    Bitmap image=BitmapFactory.decodeStream(input);
                    assertNotNull(image);
                    assertEquals(567,image.getWidth());assertEquals(341,image.getHeight());
                    assertNotEquals(image.getPixel(30,30),image.getPixel(210,150));
                    image.recycle();
                }
            }
            // Confirm the renderer is still usable after the native export finishes.
            js(a,"document.querySelector('#close-export').click();document.querySelector('#compare').click()");
            waitFor(a,"!document.querySelector('#export-dialog').open && !document.querySelector('#split').hidden",10);
            // A second import in the same editor exercises the multi-chunk file path,
            // preview sampling and release of the previous decoder and graphics context.
            js(a,"(()=>{const c=document.createElement('canvas'); c.width=4000;c.height=3000;"+
                "const g=c.getContext('2d'),tile=g.createImageData(256,256);let seed=13;"+
                "for(let k=0;k<tile.data.length;k++){seed=Math.imul(seed,1664525)+1013904223;"+
                "tile.data[k]=k%4===3?255:seed>>>24}"+
                "for(let y=0;y<c.height;y+=256)for(let x=0;x<c.width;x+=256)g.putImageData(tile,x,y);"+
                "g.fillStyle='#bf6334';g.fillRect(1100,500,1700,2000);"+
                "c.toBlob(blob=>{c.width=1;window.testBytes=blob.size;const d=new DataTransfer();"+
                "d.items.add(new File([blob],'camera.jpg',{type:'image/jpeg'}));"+
                "const f=document.getElementById('file');f.files=d.files;f.dispatchEvent(new Event('change'))},'image/jpeg',0.91)})()");
            waitFor(a,"window.testBytes>1048576 && document.querySelector('#dimensions').textContent==='4000 × 3000' && !document.querySelector('#save').disabled",180);
            String largeEngine=js(a,"document.querySelector('#engine').textContent");
            assertTrue(largeEngine, largeEngine.contains("Two depth models") && largeEngine.contains("Native CPU"));
            SystemClock.sleep(6000);
            js(a,"document.getElementById('compare').click()");
            waitFor(a,"!document.querySelector('#split').hidden",10);
            assertEquals(0,context.getCacheDir().listFiles((dir,name)->name.startsWith("focalis-ai-")||name.startsWith("focalis-tile-")).length);
        }
    }

    @Test public void editorSurvivesLostWorker() throws Exception {
        Context context = ApplicationProvider.getApplicationContext();
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        try (ActivityScenario<MainActivity> a = ActivityScenario.launch(MainActivity.class)) {
            waitFor(a,"document.querySelector('#file')?.onchange",30);
            js(a,"(()=>{const c=document.createElement('canvas');c.width=512;c.height=340;"+
                "c.toBlob(blob=>{const d=new DataTransfer();d.items.add(new File([blob],'recovery.png',{type:'image/png'}));"+
                "const f=document.getElementById('file');f.files=d.files;f.dispatchEvent(new Event('change'))})})()");
            // End only the test app's own worker while the first prediction is in flight.
            waitFor(a,"document.getElementById('status').textContent.includes('Estimating depth')",30);
            boolean interrupted = false;
            long deadline=SystemClock.elapsedRealtime()+15000;
            while(!interrupted && SystemClock.elapsedRealtime()<deadline) {
                for (ActivityManager.RunningAppProcessInfo proc : manager.getRunningAppProcesses()) {
                    if(proc.uid == android.os.Process.myUid() && proc.pid != android.os.Process.myPid()
                        && proc.processName.equals(context.getPackageName()+":inference")
                        && proc.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE) {
                        SystemClock.sleep(250);
                        android.os.Process.killProcess(proc.pid);
                        interrupted = true;
                        break;
                    }
                }
                SystemClock.sleep(50);
            }
            assertTrue("Separate inference process was not active", interrupted);
            waitFor(a,"!document.querySelector('#save').disabled && !document.querySelector('#retry-depth').hidden",40);
            js(a,"document.querySelector('[data-panel=depth-panel]').click();document.getElementById('retry-depth').click()");
            waitFor(a,"document.getElementById('status').textContent.includes('compatibility mode') && !document.querySelector('#save').disabled",150);
        }
    }
}
