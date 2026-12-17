package studio.customdepth.engine;

import android.os.Bundle;
import android.os.Build;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.graphics.Insets;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(FocalisPlugin.class);
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 26 && getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // Discard a dead renderer. BridgeActivity destroys it when the window detaches.
                    if (view.getParent() instanceof ViewGroup parent) parent.removeView(view);
                    if (!isFinishing() && !isDestroyed()) {
                        Toast.makeText(MainActivity.this,
                            "Photo preview stopped. Reopening Focalis.", Toast.LENGTH_LONG).show();
                        recreate();
                    }
                    return true;
                }
            });
        }
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().getDecorView().setBackgroundColor(0xff101114);
        WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content),(view,insets)->{
            Insets safe=insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
    }
}
