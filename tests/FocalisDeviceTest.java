package studio.customdepth.engine;

import static org.junit.Assert.*;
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
        }
    }
}
