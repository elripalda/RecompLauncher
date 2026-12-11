/*
 * RecompLauncher save door, version 2.
 *
 * Android keeps an app's own folders (its internal storage and Android/data) away from every other
 * app, so a launcher can't back up saves kept there. This file opens a small door to the save
 * folders you name, for the launchers the player allows. RecompLauncher (its own package, signed
 * with its own key) is allowed from the start. Any other launcher asks once: your game shows
 * "Allow" or "Don't Allow", and the answer is kept with that launcher's signing key. Anything
 * else gets nothing. Players then get cloud saves (and phone + PC saves, if you want) in the
 * launcher they use, without setting anything up.
 *
 * Copy this file into your app unchanged, at src/main/java/com/recomplauncher/savedoor/, and add the
 * <provider> and <activity> from docs/DEVELOPERS.md ("Save door") to your AndroidManifest.xml.
 * Nothing else in your app changes. It needs no permission and no library.
 *
 * https://github.com/elripalda/RecompLauncher/blob/main/docs/DEVELOPERS.md
 */
package com.recomplauncher.savedoor;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.view.View;
import android.widget.Button;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;

public final class RecompSaveDoor extends ContentProvider {
    public static final int VERSION = 2;

    // What another launcher sends (with startActivityForResult, to your package) to ask the player.
    public static final String ACTION_ALLOW = "com.recomplauncher.savedoor.ALLOW";

    private static final String LAUNCHER = "com.recomplauncher.app";
    // SHA-256 of the certificate RecompLauncher's releases are signed with.
    private static final String LAUNCHER_CERT = "d8da33070e8d7a714ec7fc5af25bec00656410276c8b9b9d7d13e7996cace3c5";
    // The <meta-data> under the <provider> that names the save folders.
    private static final String PLACES = "recomplauncher.saves";
    // Optional <meta-data>: more launchers you allow from the start, "package=sha256;...". It can
    // only add launchers, never keep one out that the player allowed.
    private static final String ALSO_ALLOWED = "recomplauncher.saves.launchers";
    // Where the player's answers are kept. In the no-backup folder, so Android's own backup never
    // carries them to another phone, and never through the door itself (see fileOf).
    private static final String ANSWERS = "recomplauncher-savedoor.properties";
    // After "Don't Allow", the same launcher isn't asked again for a day, so it can't nag.
    private static final long QUIET_AFTER_NO = 24L * 60 * 60 * 1000;
    // A save folder is never this big; a list past it is refused rather than cut short, so a
    // backup is never missing files without anyone knowing.
    private static final int MOST_FILES = 4000;
    private static final int DEEPEST = 24;
    private static final String PART = ".rl-part";

    @Override
    public boolean onCreate() {
        return true;
    }

    // ---------- who may ask ----------

    // The app asking, as Android vouches for it (checked against the caller's user id), or null.
    private String caller() {
        try {
            return getCallingPackage();
        } catch (SecurityException e) {
            return null;
        }
    }

    private boolean callerAllowed() {
        String pkg = caller();
        return pkg != null && allowed(getContext(), pkg);
    }

    private void mustBeAllowed() {
        if (!callerAllowed()) {
            throw new SecurityException("The player hasn't allowed this launcher. Ask first: " + ACTION_ALLOW);
        }
    }

    // A launcher may use the door when it's RecompLauncher signed with its own key, one the
    // developer listed, or one the player allowed, still signed with the key it had then. A
    // different app reusing an allowed package name has another key, so it gets nothing.
    static boolean allowed(Context c, String pkg) {
        if (pkg.equals(c.getPackageName())) {
            return false;
        }
        if (LAUNCHER.equals(pkg) && signedWith(c, pkg, LAUNCHER_CERT)) {
            return true;
        }
        String listed = alsoAllowed(c, pkg);
        if (listed != null && signedWith(c, pkg, listed)) {
            return true;
        }
        String answered = Answers.read(c).getProperty("ok:" + pkg);
        return answered != null && signedWith(c, pkg, answered);
    }

    // The developer's own extra launchers, from the provider's <meta-data>.
    private static String alsoAllowed(Context c, String pkg) {
        String spec;
        try {
            ProviderInfo info = c.getPackageManager().getProviderInfo(new ComponentName(c, RecompSaveDoor.class), PackageManager.GET_META_DATA);
            spec = info.metaData == null ? null : info.metaData.getString(ALSO_ALLOWED);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
        if (spec == null) {
            return null;
        }
        for (String one : spec.split("[;\\n]")) {
            String[] kv = one.trim().split("=");
            if (kv.length == 2 && kv[0].trim().equals(pkg) && kv[1].trim().length() == 64) {
                return kv[1].trim().toLowerCase();
            }
        }
        return null;
    }

    // Whether the installed app is signed with this certificate (SHA-256, hex). Android 9 and up
    // also accept an earlier key the app has rotated away from, as Android itself does.
    private static boolean signedWith(Context c, String pkg, String certHex) {
        PackageManager pm = c.getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                return pm.hasSigningCertificate(pkg, fromHex(certHex), PackageManager.CERT_INPUT_SHA256);
            }
            String now = signerOf(c, pkg);
            return certHex.equals(now);
        } catch (Exception e) {
            return false;
        }
    }

    // The one certificate an app is signed with now, SHA-256 in hex. Null when there's more than one
    // signer: we can't say which one the player trusts.
    static String signerOf(Context c, String pkg) {
        PackageManager pm = c.getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                SigningInfo si = info.signingInfo;
                if (si == null || si.hasMultipleSigners()) {
                    return null;
                }
                Signature[] now = si.getApkContentsSigners();
                return now == null || now.length != 1 ? null : sha256(now[0].toByteArray());
            }
            @SuppressWarnings("deprecation")
            PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
            @SuppressWarnings("deprecation")
            Signature[] sigs = info.signatures;
            return sigs == null || sigs.length != 1 ? null : sha256(sigs[0].toByteArray());
        } catch (Exception e) {
            return null;
        }
    }

    // ---------- for your game's settings ----------

    // The launchers the player allowed (package names). Show them in your settings if you like, with
    // forget() to take one back. RecompLauncher and the ones you list aren't here: they're always
    // allowed.
    public static List<String> allowedLaunchers(Context c) {
        List<String> out = new ArrayList<>();
        for (String key : Answers.read(c).stringPropertyNames()) {
            if (key.startsWith("ok:")) {
                out.add(key.substring(3));
            }
        }
        return out;
    }

    // Takes back the player's answer for a launcher, yes or no. It's asked again next time.
    public static void forget(Context c, String pkg) {
        synchronized (Answers.LOCK) {
            Properties p = Answers.read(c);
            p.remove("ok:" + pkg);
            p.remove("no:" + pkg);
            Answers.write(c, p);
        }
    }

    // ---------- the player's answers ----------

    static final class Answers {
        static final Object LOCK = new Object();

        static File file(Context c) {
            return new File(c.getNoBackupFilesDir(), ANSWERS);
        }

        static Properties read(Context c) {
            Properties p = new Properties();
            File f = file(c);
            if (!f.isFile()) {
                return p;
            }
            try (InputStream in = new FileInputStream(f)) {
                p.load(in);
            } catch (IOException e) {
                // Unreadable answers count as none: launchers ask again, nobody gets in.
                return new Properties();
            }
            return p;
        }

        // Written whole to a temporary file, then moved over the old one, so a crash never leaves
        // half an answer.
        static void write(Context c, Properties p) {
            File f = file(c);
            File tmp = new File(f.getPath() + PART);
            try (OutputStream out = new FileOutputStream(tmp)) {
                p.store(out, null);
            } catch (IOException e) {
                tmp.delete();
                return;
            }
            if (!tmp.renameTo(f)) {
                tmp.delete();
            }
        }

        static void yes(Context c, String pkg, String cert) {
            synchronized (LOCK) {
                Properties p = read(c);
                p.setProperty("ok:" + pkg, cert);
                p.remove("no:" + pkg);
                write(c, p);
            }
        }

        static void no(Context c, String pkg) {
            synchronized (LOCK) {
                Properties p = read(c);
                p.remove("ok:" + pkg);
                p.setProperty("no:" + pkg, String.valueOf(System.currentTimeMillis()));
                write(c, p);
            }
        }

        static boolean saidNoLately(Context c, String pkg) {
            String at = read(c).getProperty("no:" + pkg);
            if (at == null) {
                return false;
            }
            try {
                long when = Long.parseLong(at);
                long now = System.currentTimeMillis();
                return now >= when && now - when < QUIET_AFTER_NO;
            } catch (NumberFormatException e) {
                return false;
            }
        }
    }

    // ---------- asking the player ----------

    // A launcher that isn't allowed yet starts this with startActivityForResult (action
    // ACTION_ALLOW, your package). Android tells it who's asking (getCallingActivity), which no app
    // can fake. It answers RESULT_OK when the launcher may use the door, RESULT_CANCELED when not.
    public static final class Allow extends Activity {
        @Override
        protected void onCreate(Bundle state) {
            super.onCreate(state);
            ComponentName from = getCallingActivity();
            if (from == null) {
                done(false);
                return;
            }
            String pkg = from.getPackageName();
            if (pkg.equals(getPackageName())) {
                done(false);
                return;
            }
            if (allowed(this, pkg)) {
                done(true);
                return;
            }
            if (Answers.saidNoLately(this, pkg)) {
                done(false);
                return;
            }
            String cert = signerOf(this, pkg);
            if (cert == null) {
                done(false);
                return;
            }
            // The manifest keeps this from restarting on a turn of the phone, so it asks once.
            ask(pkg, cert);
        }

        private void ask(final String pkg, final String cert) {
            String launcher = labelOf(pkg);
            String game = String.valueOf(getApplicationInfo().loadLabel(getPackageManager()));
            String text = launcher + " wants to back up and restore your " + game + " saves, so they're kept"
                + " safe in its cloud and can go with you to other devices. Only allow a launcher you"
                + " installed yourself and trust.";
            final AlertDialog d = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Let " + launcher + " Use Your Saves?")
                .setMessage(text)
                .setPositiveButton("Allow", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        Answers.yes(Allow.this, pkg, cert);
                        done(true);
                    }
                })
                .setNegativeButton("Don't Allow", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        Answers.no(Allow.this, pkg);
                        done(false);
                    }
                })
                .setOnCancelListener(new DialogInterface.OnCancelListener() {
                    @Override
                    public void onCancel(DialogInterface dialog) {
                        // Back or a tap outside isn't an answer: nothing is kept, it can ask again.
                        done(false);
                    }
                })
                .create();
            d.setCanceledOnTouchOutside(false);
            d.show();
            // Taps that come through another app's window drawn on top are ignored, so a launcher
            // can't trick the player into pressing Allow under something else.
            View top = d.getWindow() == null ? null : d.getWindow().getDecorView();
            if (top != null) {
                top.setFilterTouchesWhenObscured(true);
            }
            Button yes = d.getButton(DialogInterface.BUTTON_POSITIVE);
            if (yes != null) {
                yes.setFilterTouchesWhenObscured(true);
            }
        }

        private String labelOf(String pkg) {
            try {
                ApplicationInfo info = getPackageManager().getApplicationInfo(pkg, 0);
                return String.valueOf(info.loadLabel(getPackageManager()));
            } catch (PackageManager.NameNotFoundException e) {
                return pkg;
            }
        }

        private void done(boolean ok) {
            setResult(ok ? RESULT_OK : RESULT_CANCELED);
            finish();
        }
    }

    // ---------- the save folders ----------

    // The folders named in the manifest, in order: "{files}/saves;{external}/saves". {files} is the
    // app's internal files folder (where SDL, Godot and LÖVE save by default), {data} the app's whole
    // private folder and {external} its folder in Android/data.
    private List<File> places() {
        Context c = getContext();
        List<File> out = new ArrayList<>();
        String spec;
        try {
            ProviderInfo info = c.getPackageManager().getProviderInfo(new ComponentName(c, RecompSaveDoor.class), PackageManager.GET_META_DATA);
            spec = info.metaData == null ? null : info.metaData.getString(PLACES);
        } catch (PackageManager.NameNotFoundException e) {
            return out;
        }
        if (spec == null) {
            return out;
        }
        for (String one : spec.split("[;\\n]")) {
            File f = place(c, one.trim());
            if (f != null) {
                out.add(f);
            }
        }
        return out;
    }

    private static File place(Context c, String t) {
        File root;
        String rest;
        if (t.startsWith("{files}")) {
            root = c.getFilesDir();
            rest = t.substring(7);
        } else if (t.startsWith("{data}")) {
            root = new File(c.getApplicationInfo().dataDir);
            rest = t.substring(6);
        } else if (t.startsWith("{external}")) {
            root = c.getExternalFilesDir(null);
            rest = t.substring(10);
        } else {
            return null;
        }
        if (root == null) {
            return null;
        }
        File f = root;
        for (String part : rest.split("/")) {
            if (part.isEmpty()) {
                continue;
            }
            if (!plainName(part)) {
                return null;
            }
            f = new File(f, part);
        }
        return f;
    }

    private static boolean plainName(String s) {
        return !s.isEmpty() && !s.equals(".") && !s.equals("..") && s.indexOf('\\') < 0 && s.indexOf('\0') < 0;
    }

    // "<folder number>/<path in it>", as the launcher names a file, to the file. Null for anything
    // that isn't a plain path inside one of the folders.
    private File fileOf(List<String> parts) {
        if (parts.size() < 2) {
            return null;
        }
        List<File> places = places();
        int i;
        try {
            i = Integer.parseInt(parts.get(0));
        } catch (NumberFormatException e) {
            return null;
        }
        if (i < 0 || i >= places.size()) {
            return null;
        }
        File root = places.get(i);
        File f = root;
        for (int k = 1; k < parts.size(); k++) {
            if (!plainName(parts.get(k))) {
                return null;
            }
            f = new File(f, parts.get(k));
        }
        try {
            String top = root.getCanonicalPath() + File.separator;
            String here = f.getCanonicalPath();
            // A link inside the folder can point anywhere; only what is really inside counts.
            if (!here.startsWith(top)) {
                return null;
            }
            // The player's answers are never a save, even under {data}: a launcher must not be able
            // to write itself (or anyone) in.
            return isAnswers(here) ? null : f;
        } catch (IOException e) {
            return null;
        }
    }

    private boolean isAnswers(String canonical) {
        try {
            String answers = Answers.file(getContext()).getCanonicalPath();
            return canonical.equals(answers) || canonical.startsWith(answers);
        } catch (IOException e) {
            return true;
        }
    }

    private File fileOf(String path) {
        if (path == null) {
            return null;
        }
        List<String> parts = new ArrayList<>();
        for (String p : path.split("/", -1)) {
            parts.add(p);
        }
        return fileOf(parts);
    }

    // ---------- what the launcher asks ----------

    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        Bundle out = new Bundle();
        // Anyone may ask whether it's allowed, so a launcher knows to ask the player first. Only
        // an allowed launcher learns more.
        if ("info".equals(method)) {
            boolean ok = callerAllowed();
            out.putInt("version", VERSION);
            out.putBoolean("allowed", ok);
            out.putString("ask", ACTION_ALLOW);
            if (ok) {
                out.putInt("places", places().size());
            }
            return out;
        }
        // A launcher can take back its own access.
        if ("forget".equals(method)) {
            String pkg = caller();
            if (pkg != null) {
                forget(getContext(), pkg);
            }
            out.putBoolean("ok", pkg != null);
            return out;
        }
        mustBeAllowed();
        switch (method) {
            case "list":
                return list();
            case "move":
                return move(arg, extras == null ? null : extras.getString("to"));
            case "delete":
                return delete(arg);
            default:
                return null;
        }
    }

    // Every file in the save folders: its path ("0/slot1.sav"), size and last change.
    private Bundle list() {
        List<String> paths = new ArrayList<>();
        List<Long> sizes = new ArrayList<>();
        List<Long> times = new ArrayList<>();
        List<File> places = places();
        Bundle out = new Bundle();
        for (int i = 0; i < places.size(); i++) {
            File root = places.get(i);
            if (!walk(root, String.valueOf(i), paths, sizes, times, 0)) {
                out.putString("error", "Too many files in " + root.getName());
                return out;
            }
        }
        long[] s = new long[sizes.size()];
        long[] t = new long[times.size()];
        for (int k = 0; k < s.length; k++) {
            s[k] = sizes.get(k);
            t[k] = times.get(k);
        }
        out.putStringArray("files", paths.toArray(new String[0]));
        out.putLongArray("sizes", s);
        out.putLongArray("times", t);
        return out;
    }

    private boolean walk(File dir, String prefix, List<String> paths, List<Long> sizes, List<Long> times, int depth) {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return true;
        }
        if (depth > DEEPEST) {
            return false;
        }
        for (File f : kids) {
            String name = f.getName();
            if (name.endsWith(PART) || isLink(f) || isAnswersFile(f)) {
                continue;
            }
            String path = prefix + "/" + name;
            if (f.isDirectory()) {
                if (!walk(f, path, paths, sizes, times, depth + 1)) {
                    return false;
                }
                continue;
            }
            if (!f.isFile()) {
                continue;
            }
            if (paths.size() >= MOST_FILES) {
                return false;
            }
            paths.add(path);
            sizes.add(f.length());
            times.add(f.lastModified());
        }
        return true;
    }

    private boolean isAnswersFile(File f) {
        try {
            return isAnswers(f.getCanonicalPath());
        } catch (IOException e) {
            return true;
        }
    }

    private static boolean isLink(File f) {
        try {
            File parent = f.getParentFile();
            String real = new File(parent.getCanonicalFile(), f.getName()).getCanonicalPath();
            return !real.equals(new File(parent.getCanonicalFile(), f.getName()).getAbsolutePath());
        } catch (IOException e) {
            return true;
        }
    }

    // The launcher writes each file under a temporary name first, then moves it into place, so the
    // game never finds half a save.
    private Bundle move(String from, String to) {
        Bundle out = new Bundle();
        File a = fileOf(from);
        File b = fileOf(to);
        if (a == null || b == null || !from.endsWith(PART) || !a.isFile()) {
            out.putBoolean("ok", false);
            return out;
        }
        out.putBoolean("ok", a.renameTo(b));
        return out;
    }

    // A save the launcher's copy doesn't have, taken away so the game sees exactly the copy.
    private Bundle delete(String path) {
        Bundle out = new Bundle();
        File f = fileOf(path);
        boolean ok = f != null && f.isFile() && f.delete();
        if (ok) {
            pruneEmpty(f.getParentFile(), path);
        }
        out.putBoolean("ok", ok);
        return out;
    }

    // Empty folders the deleted file leaves, up to (not including) the save folder itself.
    private void pruneEmpty(File dir, String path) {
        int depth = path.split("/").length - 2;
        for (int k = 0; k < depth && dir != null; k++) {
            String[] left = dir.list();
            if (left == null || left.length > 0 || !dir.delete()) {
                return;
            }
            dir = dir.getParentFile();
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        mustBeAllowed();
        File f = fileOf(uri.getPathSegments());
        if (f == null) {
            throw new FileNotFoundException("Not a save file.");
        }
        if (mode.equals("r")) {
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        // Writes only ever go to a temporary file (see move).
        if (!f.getName().endsWith(PART)) {
            throw new FileNotFoundException("Write to a temporary file first.");
        }
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) {
            throw new FileNotFoundException("Couldn't make " + dir.getName());
        }
        int write = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
        return ParcelFileDescriptor.open(f, write);
    }

    // ---------- the rest of ContentProvider, unused ----------

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        mustBeAllowed();
        return null;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        mustBeAllowed();
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        mustBeAllowed();
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        mustBeAllowed();
        return 0;
    }

    // ---------- small helpers ----------

    private static byte[] fromHex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String sha256(byte[] b) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : d) {
            sb.append(String.format("%02x", x));
        }
        return sb.toString();
    }
}
