package app.encoder.poder;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/**
 * Encoder Vitruve -> pantalla de la tablet, sin el Mac.
 * La parte Bluetooth es la misma que bridge.py; la interfaz es la misma página (assets/index.html).
 */
public class MainActivity extends Activity {
    static final UUID SVC = UUID.fromString("4fafc201-1fb5-459e-8fcc-c5c9c331914b");
    static final UUID REPS = UUID.fromString("8bfe4af5-79ad-4858-903a-b670c659b9f2");
    static final UUID TEETH = UUID.fromString("beb5483e-36e1-4688-b7f5-eabcd61b26a8");
    static final UUID KEY = UUID.fromString("bdd9354f-57be-455a-9756-e4c81a21a526");
    static final UUID RELAY = UUID.fromString("0311be00-2c80-4ead-81bd-3410a7055abb");
    static final UUID BATT = UUID.fromString("3f9a766c-c8ed-49ef-a1f4-5ebe4d1a7293");
    static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    static final String ALPH = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#/()[]{}-_=*+";

    WebView web;
    final Handler ui = new Handler(Looper.getMainLooper());
    TextToSpeech tts;
    boolean ttsReady = false;

    // ---- estado Bluetooth ----
    BluetoothAdapter adapter;
    BluetoothGatt gatt;
    BluetoothLeScanner scanner;
    ScanCallback scanCb;
    boolean wantConnected = true, connected = false, setOpen = false, scanning = false;
    String status = "buscando", devName = null, battery = null;
    Cipher aes;
    final StringBuilder repsBuf = new StringBuilder(), teethBuf = new StringBuilder();
    BluetoothGattCharacteristic cReps, cTeeth, cKey, cRelay, cBatt;
    final LinkedList<Runnable> ops = new LinkedList<>();
    boolean opBusy = false;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // inspección por USB (adb) solo en tu versión personal, para medir la fluidez
        try { getAssets().open("devtools").close(); WebView.setWebContentsDebuggingEnabled(true); } catch (Exception ignored) {}
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        web.setBackgroundColor(0xFF0F1115);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                ui.post(() -> {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        req.grant(req.getResources());
                    } else {
                        pendingMic = req;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
                    }
                });
            }
        });
        web.loadUrl("file:///android_asset/index.html");

        tts = new TextToSpeech(this, st -> {
            if (st == TextToSpeech.SUCCESS) {
                tts.setLanguage(new Locale("es", "ES"));
                ttsReady = true;
            }
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { js("window.__ttsDone && window.__ttsDone(" + JSONObject.quote(id) + ")"); }
            @Override public void onError(String id) { onDone(id); }
        });

        BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        adapter = bm != null ? bm.getAdapter() : null;
        askPermissionsThenStart();
    }

    PermissionRequest pendingMic;

    void askPermissionsThenStart() {
        List<String> need = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 1);
        else startLoop();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == 1) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) startLoop();
            else { setStatus("sin permiso"); log("Sin el permiso de «Ubicación», Android no deja buscar el encoder. Ábrelo en Ajustes > Apps > Encoder > Permisos."); }
        } else if (code == 2 && pendingMic != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pendingMic.grant(pendingMic.getResources());
            else pendingMic.deny();
            pendingMic = null;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT >= 19) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    protected void onDestroy() {
        wantConnected = false;
        stopScan();
        if (gatt != null) { try { if (setOpen) writeRelay("F26/9!7"); gatt.disconnect(); gatt.close(); } catch (Exception ignored) {} }
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    // ---- hacia la página ----
    void js(final String code) { ui.post(() -> web.evaluateJavascript(code, null)); }

    void emit(JSONObject o) { js("window.__native && window.__native(" + o.toString() + ")"); }

    void log(String m) {
        try { emit(new JSONObject().put("type", "log").put("msg", m)); } catch (Exception ignored) {}
    }

    void setStatus(String s) { status = s; pushStatus(); }

    void pushStatus() {
        try {
            emit(new JSONObject().put("type", "status").put("status", status).put("name", devName == null ? JSONObject.NULL : devName)
                    .put("battery", battery == null ? JSONObject.NULL : battery).put("setOpen", setOpen));
        } catch (Exception ignored) {}
    }

    // ---- bucle de conexión: busca, conecta y vuelve a buscar si se corta ----
    void startLoop() {
        if (adapter == null) { setStatus("sin Bluetooth"); log("Esta tablet no tiene Bluetooth."); return; }
        ui.post(this::tick);
    }

    void tick() {
        if (!wantConnected || gatt != null || scanning) return;
        if (!adapter.isEnabled()) {
            setStatus("Bluetooth apagado");
            ui.postDelayed(this::tick, 2000);
            return;
        }
        if (Build.VERSION.SDK_INT >= 28) {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm != null && !lm.isLocationEnabled()) {
                setStatus("activa la ubicación");
                log("Android necesita la «Ubicación» encendida para encontrar el encoder (no se usa ni se guarda).");
                ui.postDelayed(this::tick, 3000);
                return;
            }
        }
        startScan();
    }

    void startScan() {
        scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) { ui.postDelayed(this::tick, 2000); return; }
        setStatus("buscando");
        scanning = true;
        scanCb = new ScanCallback() {
            @Override
            public void onScanResult(int type, ScanResult r) {
                BluetoothDevice d = r.getDevice();
                ScanRecord rec = r.getScanRecord();
                String name = rec != null && rec.getDeviceName() != null ? rec.getDeviceName() : d.getName();
                boolean hasSvc = rec != null && rec.getServiceUuids() != null && rec.getServiceUuids().contains(new ParcelUuid(SVC));
                if ((name != null && name.startsWith("Vit")) || hasSvc) {
                    stopScan();
                    devName = name != null ? name : "Vitruve";
                    connect(d);
                }
            }
            @Override
            public void onScanFailed(int code) {
                scanning = false;
                log("Error buscando (" + code + "), reintento…");
                ui.postDelayed(MainActivity.this::tick, 3000);
            }
        };
        ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        try { scanner.startScan(null, st, scanCb); } catch (Exception e) { scanning = false; log("No pude buscar: " + e.getMessage()); ui.postDelayed(this::tick, 3000); return; }
        // si en 12 s no aparece, reinicia la búsqueda (algunas tablets la cortan solas)
        ui.postDelayed(() -> { if (scanning) { stopScan(); tick(); } }, 12000);
    }

    void stopScan() {
        if (scanning && scanner != null && scanCb != null) { try { scanner.stopScan(scanCb); } catch (Exception ignored) {} }
        scanning = false;
    }

    void connect(BluetoothDevice d) {
        setStatus("conectando");
        ops.clear(); opBusy = false;
        if (Build.VERSION.SDK_INT >= 23) gatt = d.connectGatt(this, false, cb, BluetoothDevice.TRANSPORT_LE);
        else gatt = d.connectGatt(this, false, cb);
    }

    void dropConnection() {
        BluetoothGatt g = gatt;
        gatt = null; connected = false; setOpen = false;
        if (g != null) { try { g.close(); } catch (Exception ignored) {} }
        setStatus(wantConnected ? "buscando" : "desconectado");
        ui.postDelayed(this::tick, 2000);
    }

    // ---- cola de operaciones (Android hace una sola a la vez) ----
    void enqueue(Runnable r) { ui.post(() -> { ops.add(r); next(); }); }

    void next() {
        if (opBusy || ops.isEmpty() || gatt == null) return;
        opBusy = true;
        Runnable r = ops.poll();
        try { r.run(); } catch (Exception e) { log("Error Bluetooth: " + e.getMessage()); opDone(); }
    }

    void opDone() { ui.post(() -> { opBusy = false; next(); }); }

    void writeChar(final BluetoothGattCharacteristic c, final byte[] v) {
        enqueue(() -> {
            c.setValue(v);
            c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            if (gatt == null || !gatt.writeCharacteristic(c)) { log("No pude escribir en el encoder"); opDone(); }
        });
    }

    void readChar(final BluetoothGattCharacteristic c) {
        enqueue(() -> { if (gatt == null || !gatt.readCharacteristic(c)) opDone(); });
    }

    void writeRelay(String cmd) { if (cRelay != null) writeChar(cRelay, cmd.getBytes(StandardCharsets.US_ASCII)); }

    static String makeKey() {
        Random r = new Random();
        StringBuilder t = new StringBuilder();
        for (int i = 0; i < 15; i++) t.append(ALPH.charAt(r.nextInt(ALPH.length())));
        t.insert(2, String.valueOf(7 + r.nextInt(3)));
        t.insert(5, String.valueOf(r.nextInt(10)));
        t.insert(9, String.valueOf(r.nextInt(4)));
        t.insert(15, "x");
        return t.toString();
    }

    String dec(byte[] b) {
        try {
            int n = b.length / 16 * 16;
            if (n == 0) return "";
            byte[] out = aes.doFinal(b, 0, n);
            return new String(out, StandardCharsets.UTF_8).replace("\u0000", "");
        } catch (Exception e) { return ""; }
    }

    final BluetoothGattCallback cb = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int st, int ns) {
            if (g != gatt) { try { g.close(); } catch (Exception ignored) {} return; }
            if (ns == BluetoothProfile.STATE_CONNECTED) {
                ui.post(() -> { if (!g.requestMtu(247)) g.discoverServices(); });
            } else if (ns == BluetoothProfile.STATE_DISCONNECTED) {
                log("Encoder desconectado");
                ui.post(MainActivity.this::dropConnection);
            }
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int mtu, int st) { ui.post(g::discoverServices); }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int st) {
            BluetoothGattService s = g.getService(SVC);
            if (s == null) { log("Este aparato no parece un encoder Vitruve"); ui.post(() -> { g.disconnect(); }); return; }
            cReps = s.getCharacteristic(REPS); cTeeth = s.getCharacteristic(TEETH); cKey = s.getCharacteristic(KEY);
            cRelay = s.getCharacteristic(RELAY); cBatt = s.getCharacteristic(BATT);
            try {
                String key = makeKey();
                aes = Cipher.getInstance("AES/ECB/NoPadding");
                aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key.substring(0, key.length() - 3).getBytes(StandardCharsets.US_ASCII), "AES"));
                // El encoder no tiene el descriptor que Android usa para suscribirse; basta con activar la escucha local.
                for (BluetoothGattCharacteristic c : new BluetoothGattCharacteristic[]{cReps, cTeeth}) {
                    g.setCharacteristicNotification(c, true);
                    final BluetoothGattDescriptor d = c.getDescriptor(CCCD);
                    if (d != null) enqueue(() -> { d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE); if (!g.writeDescriptor(d)) opDone(); });
                }
                writeChar(cKey, key.getBytes(StandardCharsets.US_ASCII));
                readChar(cBatt);
                enqueue(() -> { connected = true; setStatus("conectado"); log("Conectado a " + devName); opDone(); });
            } catch (Exception e) { log("Error preparando la conexión: " + e.getMessage()); }
        }

        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int st) { opDone(); }
        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int st) { opDone(); }

        @Override
        public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int st) {
            if (BATT.equals(c.getUuid()) && c.getValue() != null) {
                String v = new String(c.getValue(), StandardCharsets.US_ASCII).replaceAll("[^0-9]", "");
                battery = v.isEmpty() ? null : v;
                pushStatus();
            }
            opDone();
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            byte[] v = c.getValue();
            if (v == null || aes == null) return;
            final String t = dec(v);
            final UUID u = c.getUuid();
            ui.post(() -> { if (REPS.equals(u)) onReps(t); else if (TEETH.equals(u)) onTeeth(t); });
        }
    };

    // ---- lectura de repeticiones: igual que bridge.py ----
    void onReps(String t) { if (setOpen) repsBuf.append(t); }

    void onTeeth(String t) {
        if (!setOpen) return;
        teethBuf.append(t);
        if (teethBuf.indexOf("&") < 0) return;
        List<Double> vals = new ArrayList<>();
        for (String x : teethBuf.toString().split("\\$")) {
            try { vals.add(Double.parseDouble(x.replace("@", "").replace("&", ""))); } catch (Exception ignored) {}
        }
        if (vals.size() > 0) vals.remove(0);
        if (vals.isEmpty()) return;
        int imax = 0;
        for (int i = 1; i < vals.size(); i++) if (vals.get(i) > vals.get(imax)) imax = i;
        double pct = (imax + 1) * 100.0 / vals.size();
        String raw = repsBuf + "%" + String.format(Locale.US, "%.2f", pct);
        repsBuf.setLength(0); teethBuf.setLength(0);
        String[] parts = raw.split("\\^");
        for (int i = 0; i < parts.length; i++) {
            String part = parts[i];
            if (part.isEmpty()) continue;
            try {
                JSONObject rep = parseRep(part);
                if (i == parts.length - 1) rep.put("vel", new org.json.JSONArray(vals));   // para la curva de fuerza
                emitRep(rep);
            } catch (Exception e) { log("No pude leer una repetición: " + part); }
        }
    }

    static String[] sp(String x, String d) {
        int i = x.indexOf(d);
        return i < 0 ? new String[]{x, ""} : new String[]{x.substring(0, i), x.substring(i + 1)};
    }

    static Object num(String x) {
        if (x == null || x.isEmpty()) return JSONObject.NULL;
        try { return Double.parseDouble(x); } catch (Exception e) { return JSONObject.NULL; }
    }

    static JSONObject parseRep(String s) throws Exception {
        String typ = s.contains("C") ? "concentric" : "eccentric";
        s = s.replace("&", "");
        String[] a = sp(s, "*"), b = sp(a[1], "#"), c = sp(b[1], "$"), d = sp(c[1], "?"), e = sp(d[1], "/");
        String[] f = sp(e[1], typ.equals("eccentric") ? "E" : "C"), g = sp(f[1], "%");
        JSONObject r = new JSONObject();
        String n = a[0].replace("@", "");
        r.put("n", n.isEmpty() ? 0 : (int) Double.parseDouble(n));
        r.put("type", typ);
        r.put("mpv", num(b[0])); r.put("rom", num(c[0])); r.put("pv", num(d[0])); r.put("mv", num(e[0]));
        r.put("pacc", num(f[0])); r.put("macc", num(g[0]));
        Object rom = num(c[0]), mv = num(e[0]), pct = num(g[1]);
        if (rom instanceof Double && mv instanceof Double && pct instanceof Double && (Double) mv != 0)
            r.put("ttp", ((Double) rom / 100) / (Double) mv * ((Double) pct / 100) * 1000);
        else r.put("ttp", JSONObject.NULL);
        r.put("raw", s);
        r.put("t", System.currentTimeMillis() / 1000.0);
        return r;
    }

    void emitRep(JSONObject rep) {
        try { emit(new JSONObject().put("type", "rep").put("rep", rep)); } catch (Exception ignored) {}
    }

    // ---- lo que la página puede pedir ----
    class Bridge {
        @JavascriptInterface
        public String startSet(int rom, boolean ecc) {
            if (!connected || gatt == null) return "Encoder no conectado";
            rom = Math.max(10, Math.min(99, rom));
            final String cmd = "S" + rom + (ecc ? "EM" : "CM") + "!7";
            final int romF = rom;
            ui.post(() -> {
                repsBuf.setLength(0); teethBuf.setLength(0);
                writeRelay(cmd);
                setOpen = true; pushStatus(); log("Serie abierta (recorrido mín. " + romF + " cm)");
            });
            return "";
        }

        @JavascriptInterface
        public void stopSet() {
            ui.post(() -> {
                if (!setOpen) return;
                setOpen = false;
                writeRelay("F26/9!7");
                if (cBatt != null) readChar(cBatt);
                pushStatus(); log("Serie cerrada");
            });
        }

        @JavascriptInterface
        public void connect() { ui.post(() -> { wantConnected = true; tick(); }); }

        @JavascriptInterface
        public void disconnect() {
            ui.post(() -> {
                wantConnected = false; stopScan();
                if (gatt != null) { if (setOpen) { setOpen = false; writeRelay("F26/9!7"); } final BluetoothGatt g = gatt; ui.postDelayed(g::disconnect, 300); }
                else setStatus("desconectado");
            });
        }

        @JavascriptInterface
        public void status() { pushStatus(); }

        @JavascriptInterface
        public boolean speak(String text, float rate, float pitch, String id) {
            if (!ttsReady) return false;
            tts.setSpeechRate(rate > 0 ? rate : 1f);
            tts.setPitch(pitch > 0 ? pitch : 1f);
            Bundle p = new Bundle();
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, p, id);
            return true;
        }

        @JavascriptInterface
        public void stopSpeak() { if (tts != null) tts.stop(); }

        /** Guarda un archivo de texto en Descargas y avisa. */
        @JavascriptInterface
        public String saveText(String name, String text, String mime) {
            try {
                byte[] data = text.getBytes(StandardCharsets.UTF_8);
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(data); }
                } else {
                    File f = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name);
                    try (FileOutputStream os = new FileOutputStream(f)) { os.write(data); }
                }
                ui.post(() -> Toast.makeText(MainActivity.this, "Guardado en Descargas: " + name, Toast.LENGTH_LONG).show());
                return "";
            } catch (Exception e) { return e.getMessage(); }
        }

        @JavascriptInterface
        public void openSettings() {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
            startActivity(i);
        }
    }
}
