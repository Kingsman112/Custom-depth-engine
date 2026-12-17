package studio.customdepth.engine;

import android.content.*;
import android.os.*;
import java.io.*;
import java.util.concurrent.*;

/** Called only from the plugin's serial executor. Binder carries no image or tensor payloads. */
final class InferenceClient {
    private final Context context;
    private boolean accelerate;

    InferenceClient(Context context) {
        this.context = context.getApplicationContext();
        // NNAPI was deprecated in Android 15. A vendor driver abort cannot be caught in Java.
        accelerate = Build.VERSION.SDK_INT >= 29 && Build.VERSION.SDK_INT < 35 &&
            !Build.HARDWARE.startsWith("ranchu") && !Build.HARDWARE.startsWith("goldfish");
    }

    String run(File file, String name, byte[] rgb) throws Exception {
        if (accelerate) {
            try { return request(file, name, rgb, true); }
            catch (IOException | ExecutionException failure) { accelerate = false; }
        }
        return request(file, name, rgb, false);
    }

    private String request(File file, String name, byte[] rgb, boolean accelerated) throws Exception {
        try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(rgb); }
        CompletableFuture<Integer> result = new CompletableFuture<>();
        Messenger replies = new Messenger(new Handler(Looper.getMainLooper(), message -> {
            result.complete(message.what);
            return true;
        }));
        ServiceConnection connection = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName component, IBinder binder) {
                if (result.isDone()) return;
                Message request = Message.obtain();
                request.replyTo = replies;
                request.getData().putString("model", name);
                request.getData().putString("file", file.getName());
                request.getData().putBoolean("accelerated", accelerated);
                try { new Messenger(binder).send(request); }
                catch (RemoteException e) { result.completeExceptionally(e); }
            }
            @Override public void onServiceDisconnected(ComponentName component) {
                result.completeExceptionally(new IOException("Depth worker stopped"));
            }
            @Override public void onBindingDied(ComponentName component) { onServiceDisconnected(component); }
            @Override public void onNullBinding(ComponentName component) { onServiceDisconnected(component); }
        };
        Intent intent = new Intent(context, InferenceService.class);
        if (!context.bindService(intent, connection, Context.BIND_AUTO_CREATE))
            throw new IOException("Cannot start depth worker");
        try {
            int backend = result.get(90, TimeUnit.SECONDS);
            if (backend == 0) throw new IOException("Depth worker failed");
            return backend == 2 ? "NNAPI + CPU" : "Native CPU";
        } finally {
            result.cancel(false);
            context.unbindService(connection);
        }
    }
}
