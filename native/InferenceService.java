package studio.customdepth.engine;

import android.app.Service;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.os.*;
import ai.onnxruntime.*;
import java.io.*;
import java.nio.*;
import java.nio.channels.FileChannel;
import java.util.Collections;

/** Only the private :inference process loads ONNX and device drivers. */
public final class InferenceService extends Service {
    private HandlerThread thread;
    private Messenger requests;

    @Override public void onCreate() {
        super.onCreate();
        thread = new HandlerThread("Focalis model worker");
        thread.start();
        requests = new Messenger(new Handler(thread.getLooper(), this::process));
    }

    @Override public IBinder onBind(Intent intent) { return requests.getBinder(); }

    private boolean process(Message request) {
        Message reply = Message.obtain();
        try {
            Bundle job = request.getData();
            String name = job.getString("model", "");
            String token = job.getString("file", "");
            if (!token.matches("focalis-ai-[a-zA-Z0-9_-]+[.]bin") ||
                !("depth".equals(name) || "second".equals(name) || "portrait".equals(name))) {
                throw new IOException("Invalid inference request");
            }
            File data = new File(getCacheDir(), token);
            int n = name.equals("portrait") ? 512 : 448;
            FloatBuffer input = normalize(data, n);
            try (AssetFileDescriptor asset = getAssets().openFd("public/" + name + ".onnx");
                 FileInputStream stream = new FileInputStream(asset.getFileDescriptor())) {
                ByteBuffer model = stream.getChannel().map(FileChannel.MapMode.READ_ONLY,
                    asset.getStartOffset(), asset.getLength());
                boolean accelerated = job.getBoolean("accelerated");
                predict(data, model, n, input, accelerated);
                reply.what = accelerated ? 2 : 1;
            }
        } catch (Exception | LinkageError | OutOfMemoryError failure) {
            android.util.Log.w("FocalisAI", "Prediction failed: " + failure.getClass().getSimpleName());
            reply.what = 0;
        }
        try { request.replyTo.send(reply); } catch (RemoteException ignored) { /* Editor closed. */ }
        return true;
    }

    // The bridge sends RGB bytes. Expand directly to native CHW only in this worker.
    private FloatBuffer normalize(File file, int n) throws IOException {
        int area = n*n;
        byte[] rgb = new byte[area*3];
        try (DataInputStream in = new DataInputStream(new FileInputStream(file))) {
            in.readFully(rgb);
        }
        float[] mean = n == 512 ? new float[]{.5f,.5f,.5f} : new float[]{.485f,.456f,.406f};
        float[] sd = n == 512 ? mean : new float[]{.229f,.224f,.225f};
        FloatBuffer data = ByteBuffer.allocateDirect(area*12).order(ByteOrder.nativeOrder()).asFloatBuffer();
        for (int c=0; c<3; c++) {
            for (int i=0; i<area; i++) data.put(((rgb[3*i+c]&255)/255f-mean[c])/sd[c]);
        }
        data.rewind();
        return data;
    }

    private void predict(File file, ByteBuffer model, int n, FloatBuffer input, boolean accelerated)
            throws OrtException, IOException {
        OrtEnvironment env = OrtEnvironment.getEnvironment();
        try (OrtSession.SessionOptions options = new OrtSession.SessionOptions()) {
            options.setIntraOpNumThreads(2);
            options.setCPUArenaAllocator(false);
            options.setMemoryPatternOptimization(false);
            if (accelerated) options.addNnapi();
            try (OrtSession session = env.createSession(model, options);
                 OnnxTensor tensor = OnnxTensor.createTensor(env, input, new long[]{1,3,n,n});
                 OrtSession.Result output = session.run(Collections.singletonMap(
                    session.getInputNames().iterator().next(), tensor))) {
                FloatBuffer values = ((OnnxTensor)output.get(0)).getFloatBuffer();
                if (values.remaining() != n*n) throw new IOException("Wrong tensor dimensions");
                byte[] bytes = new byte[n*n*4];
                ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().put(values);
                try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
            }
        }
    }

    @Override public void onDestroy() {
        thread.quitSafely();
        super.onDestroy();
    }
}
