package local.iptv.platform;

import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final int C_BG = 0xFF141414;
    private static final int C_PANEL = 0xFF181818;
    private static final int C_ROW = 0xFF141414;
    private static final int C_ROW_ACTIVE = 0xFF262626;
    private static final int C_LINE = 0xFF333333;
    private static final int C_TEXT = 0xFFFFFFFF;
    private static final int C_MUTE = 0xFFB3B3B3;
    private static final int C_ACCENT = 0xFFE50914;
    private static final int C_ACCENT_SOFT = 0x55E50914;
    private static final int C_LIVE = 0xFFE50914;
    private static final int TARGET_BUFFER_BYTES = 12 * 1024 * 1024;
    private static final float[] SPEEDS = {0.75f, 1f, 1.25f, 1.5f, 2f};
    private static final long SEEK_STEP_MS = 10000L;
    private static final long SEEK_APPLY_DELAY_MS = 180L;
    private static final long SEEK_HOLD_FALLBACK_MS = 500L;

    private final Handler handler = new Handler(Looper.getMainLooper());

    private Dialog dialog;
    private ExoPlayer player;
    private PlayerView playerView;

    private FrameLayout root;
    private View topShade, bottomShade, panelScrim;
    private LinearLayout topBar, bottomBar, panel, panelRows, errorBox;
    private TextView titleView, liveBadge, timeView, seekHint, errorMessage;
    private SeekBar seekBar;
    private ProgressBar buffering;
    private ImageButton playButton, centerPlay, rewindButton, forwardButton, prevChannel, nextChannel;
    private Button errorRetry, errorExit;

    private String currentUrl = "";
    private String currentTitle = "";
    private String mediaId = "";
    private boolean isLive = false;
    private boolean controlsVisible = true;
    private boolean panelOpen = false;
    private String panelScreen = "";
    private boolean errorVisible = false;
    private boolean seeking = false;
    private long pendingSeekMs = -1L;
    private boolean resumeChecked = false;
    private long pendingResumeMs = 0L;
    private boolean textDisabled = true;
    private float currentSpeed = 1f;
    private int resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT;

    private TrackGroup audioGroup;
    private int audioIndex = -1;
    private TrackGroup textGroup;
    private int textIndex = -1;
    private TrackGroup videoGroup;
    private int videoIndex = -1;

    private long lastSave = 0L;
    private long lastProgressNotify = 0L;
    private String endedMediaId = "";

    private static final class TrackRef {
        final Tracks.Group group;
        final int index;
        final Format format;

        TrackRef(Tracks.Group group, int index, Format format) {
            this.group = group;
            this.index = index;
            this.format = format;
        }
    }

    private static final class Option {
        final String label;
        final String state;
        final boolean selected;
        final Runnable action;

        Option(String label, String state, boolean selected, Runnable action) {
            this.label = label;
            this.state = state;
            this.selected = selected;
            this.action = action;
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", true);
        call.resolve(result);
    }

    @PluginMethod
    public void play(PluginCall call) {
        final String url = call.getString("url");
        final String title = safeTitle(call.getString("title"));
        final String id = call.getString("id", url);
        Boolean liveValue = call.getBoolean("live");
        final boolean live = liveValue != null && liveValue;
        if (url == null || url.isEmpty()) {
            call.reject("Falta la URL del stream");
            return;
        }

        getActivity().runOnUiThread(() -> {
            if (player != null && dialog != null && dialog.isShowing()) {
                savePosition();
                currentUrl = url;
                currentTitle = title;
                mediaId = id == null ? url : id;
                isLive = live;
                resumeChecked = false;
                pendingResumeMs = resumePosition(id, live);
                lastSave = 0L;
                lastProgressNotify = 0L;
                endedMediaId = "";
                titleView.setText(currentTitle);
                updateLiveChrome();
                applyDefaultTracks();
                player.setMediaItem(buildMediaItem(currentUrl, mediaId, isLive));
                player.prepare();
                player.setPlayWhenReady(true);
                hideError();
                showControls();
                call.resolve();
                return;
            }
            closeInternal();
            currentUrl = url;
            currentTitle = title;
            mediaId = id == null ? url : id;
            isLive = live;
            resumeChecked = false;
            pendingResumeMs = resumePosition(id, live);
            lastSave = 0L;
            lastProgressNotify = 0L;
            endedMediaId = "";
            loadResizeMode();
            buildDialog();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (player != null) {
                player.setPlayWhenReady(false);
                updatePlayState();
                showControls();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            closeInternal();
            call.resolve();
        });
    }

    // ---------- Construcción de la interfaz ----------

    private void buildDialog() {
        dialog = new Dialog(getActivity(), android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        root = new FrameLayout(getContext());
        root.setBackgroundColor(Color.BLACK);
        root.setKeepScreenOn(true);
        root.setFocusable(true);

        playerView = (PlayerView) LayoutInflater.from(getContext())
                .inflate(R.layout.native_player, root, false);
        playerView.setUseController(false);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
        playerView.setKeepContentOnPlayerReset(true);
        playerView.setResizeMode(resizeMode);
        playerView.setFocusable(false);
        playerView.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        root.addView(playerView, match());

        SubtitleView subtitleView = playerView.getSubtitleView();
        if (subtitleView != null) {
            subtitleView.setStyle(new CaptionStyleCompat(Color.WHITE, 0x99000000, Color.TRANSPARENT,
                    CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, null));
            subtitleView.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, 26f);
        }

        View touchLayer = new View(getContext());
        touchLayer.setFocusable(false);
        touchLayer.setOnClickListener(v -> toggleControls());
        root.addView(touchLayer, match());

        buffering = new ProgressBar(getContext());
        buffering.setIndeterminate(true);
        buffering.setVisibility(View.GONE);
        root.addView(buffering, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));

        // Sombreado superior + barra de título.
        topShade = new View(getContext());
        topShade.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xCC000000, 0x00000000}));
        root.addView(topShade, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(150), Gravity.TOP));

        topBar = new LinearLayout(getContext());
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(20), dp(14), dp(20), dp(14));

        ImageButton back = iconButton(android.R.drawable.ic_menu_revert, "Volver al catálogo");
        back.setOnClickListener(v -> closeInternal());
        topBar.addView(back, new LinearLayout.LayoutParams(dp(56), dp(56)));

        titleView = new TextView(getContext());
        titleView.setText(currentTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(22f);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setPadding(dp(14), 0, dp(14), 0);
        topBar.addView(titleView, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        liveBadge = new TextView(getContext());
        liveBadge.setText("● EN VIVO");
        liveBadge.setTextColor(Color.WHITE);
        liveBadge.setTextSize(13f);
        liveBadge.setGravity(Gravity.CENTER);
        liveBadge.setPadding(dp(12), dp(6), dp(12), dp(6));
        liveBadge.setBackground(roundRect(C_LIVE, 8));
        topBar.addView(liveBadge, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        root.addView(topBar, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(150), Gravity.TOP));

        // Sombreado inferior + barra de controles.
        bottomShade = new View(getContext());
        bottomShade.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                new int[]{0xE6000000, 0x00000000}));
        root.addView(bottomShade, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(220), Gravity.BOTTOM));

        bottomBar = new LinearLayout(getContext());
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setPadding(dp(28), dp(10), dp(28), dp(20));

        seekHint = new TextView(getContext());
        seekHint.setTextSize(14f);
        seekHint.setTextColor(C_MUTE);
        seekHint.setSingleLine(true);
        seekHint.setEllipsize(TextUtils.TruncateAt.END);
        seekHint.setGravity(Gravity.CENTER_VERTICAL);
        seekHint.setVisibility(View.INVISIBLE);
        bottomBar.addView(seekHint, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(24)));

        seekBar = new SeekBar(getContext());
        seekBar.setMax(1000);
        seekBar.setFocusable(true);
        seekBar.setSplitTrack(false);
        seekBar.setPadding(dp(16), dp(9), dp(16), dp(9));
        seekBar.setBackground(stateBackground(Color.TRANSPARENT, 0x33FFFFFF, 14));
        seekBar.setContentDescription("Barra de tiempo. Izquierda y derecha mueven 10 segundos");
        styleSeekBar(false);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (!fromUser || player == null || isLive) return;
                long dur = player.getDuration();
                if (dur <= 0) return;
                pendingSeekMs = (long) (dur * (progress / 1000.0));
                seeking = true;
                timeView.setTextColor(C_ACCENT);
                timeView.setText(formatTime(pendingSeekMs) + "  /  " + formatTime(dur));
                seekHint.setText("Ir a " + formatTime(pendingSeekMs));
                seekHint.setTextColor(C_ACCENT);
                seekHint.setVisibility(View.VISIBLE);
                scheduleHide();
            }

            @Override
            public void onStartTrackingTouch(SeekBar sb) {
                seeking = true;
                handler.removeCallbacks(seekApplyRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                if (pendingSeekMs >= 0) applyPendingSeek();
                else {
                    seeking = false;
                    if (controlsVisible) updateProgress();
                }
            }
        });
        seekBar.setOnKeyListener((v, keyCode, event) -> handleSeekBarKey(keyCode, event));
        seekBar.setOnFocusChangeListener((v, hasFocus) -> {
            styleSeekBar(hasFocus);
            if (hasFocus) {
                refreshSeekHint();
            } else {
                if (pendingSeekMs >= 0) applyPendingSeek();
                if (seekHint != null) seekHint.setVisibility(View.INVISIBLE);
                if (timeView != null) timeView.setTextColor(C_TEXT);
            }
        });
        bottomBar.addView(seekBar, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48)));

        LinearLayout row = new LinearLayout(getContext());
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        LinearLayout leftBox = new LinearLayout(getContext());
        leftBox.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        timeView = new TextView(getContext());
        timeView.setText("0:00 / --:--");
        timeView.setTextColor(C_TEXT);
        timeView.setTextSize(15f);
        leftBox.addView(timeView);
        row.addView(leftBox, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        LinearLayout transport = new LinearLayout(getContext());
        transport.setGravity(Gravity.CENTER);
        transport.setOrientation(LinearLayout.HORIZONTAL);

        prevChannel = iconButton(android.R.drawable.ic_media_previous, "Canal anterior");
        prevChannel.setOnClickListener(v -> requestZap(-1));
        transport.addView(prevChannel, new LinearLayout.LayoutParams(dp(64), dp(64)));

        rewindButton = iconButton(android.R.drawable.ic_media_rew, "Retroceder 10 segundos");
        rewindButton.setOnClickListener(v -> seekBy(-10000));
        transport.addView(rewindButton, new LinearLayout.LayoutParams(dp(64), dp(64)));

        playButton = iconButton(android.R.drawable.ic_media_pause, "Pausar");
        playButton.setOnClickListener(v -> togglePlay());
        transport.addView(playButton, new LinearLayout.LayoutParams(dp(78), dp(78)));

        forwardButton = iconButton(android.R.drawable.ic_media_ff, "Adelantar 10 segundos");
        forwardButton.setOnClickListener(v -> seekBy(10000));
        transport.addView(forwardButton, new LinearLayout.LayoutParams(dp(64), dp(64)));

        nextChannel = iconButton(android.R.drawable.ic_media_next, "Canal siguiente");
        nextChannel.setOnClickListener(v -> requestZap(1));
        transport.addView(nextChannel, new LinearLayout.LayoutParams(dp(64), dp(64)));

        row.addView(transport, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout rightBox = new LinearLayout(getContext());
        rightBox.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        ImageButton settings = iconButton(android.R.drawable.ic_menu_preferences, "Ajustes del reproductor");
        settings.setOnClickListener(v -> openPanel());
        rightBox.addView(settings, new LinearLayout.LayoutParams(dp(60), dp(60)));
        row.addView(rightBox, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        bottomBar.addView(row, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(bottomBar, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        centerPlay = iconButton(android.R.drawable.ic_media_play, "Reproducir");
        centerPlay.setBackground(roundRect(0x99000000, 40));
        centerPlay.setOnClickListener(v -> togglePlay());
        root.addView(centerPlay, new FrameLayout.LayoutParams(dp(96), dp(96), Gravity.CENTER));

        panelScrim = new View(getContext());
        panelScrim.setBackgroundColor(0x99000000);
        panelScrim.setOnClickListener(v -> closePanel());
        panelScrim.setVisibility(View.GONE);
        root.addView(panelScrim, match());

        panel = new LinearLayout(getContext());
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackground(panelBackground());
        panel.setPadding(dp(18), dp(18), dp(18), dp(18));
        panel.setVisibility(View.GONE);
        int panelWidth = Math.min(dp(460), (int) (getContext().getResources().getDisplayMetrics().widthPixels * 0.5f));
        root.addView(panel, new FrameLayout.LayoutParams(panelWidth, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.END));

        buildErrorBox();

        // Ajustes pensados para Chromecast/TV de 2 GB RAM y redes lentas:
        // tope estricto de 12 MB de buffer, back-buffer de 5 s, fallback de
        // decodificadores y redirecciones http/https habituales en listas IPTV.
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(15000, 45000, 2000, 4000)
                .setBackBuffer(5000, false)
                .setTargetBufferBytes(TARGET_BUFFER_BYTES)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(getContext())
                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
                .setEnableDecoderFallback(true);
        player = new ExoPlayer.Builder(getContext(), renderersFactory)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(
                        new DefaultDataSource.Factory(getContext(), httpFactory)))
                .setLoadControl(loadControl)
                .build();
        player.setHandleAudioBecomingNoisy(true);
        player.setAudioAttributes(new AudioAttributes.Builder()
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .setUsage(C.USAGE_MEDIA)
                .build(), true);
        playerView.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_READY) {
                    if (!resumeChecked && !isLive && player != null) {
                        long dur = player.getDuration();
                        if (dur > 0) {
                            resumeChecked = true;
                            if (pendingResumeMs > 30000 && pendingResumeMs < dur - 15000) {
                                player.seekTo(pendingResumeMs);
                            } else if (player.getCurrentPosition() >= dur - 15000) {
                                player.seekTo(0);
                            }
                            pendingResumeMs = 0;
                        }
                    }
                    hideError();
                } else if (state == Player.STATE_ENDED && !isLive) {
                    notifyPlaybackProgress(true);
                    if (!mediaId.equals(endedMediaId)) {
                        endedMediaId = mediaId;
                        JSObject payload = new JSObject();
                        payload.put("channelId", mediaId);
                        payload.put("positionMs", player == null ? 0L : player.getCurrentPosition());
                        payload.put("durationMs", player == null ? 0L : player.getDuration());
                        notifyListeners("playbackEnded", payload);
                    }
                }
                updateBuffering();
                updatePlayState();
            }

            @Override
            public void onIsPlayingChanged(boolean playing) {
                updatePlayState();
                if (playing) scheduleHide();
                else if (!errorVisible) showControls();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                showError(spanishError(error));
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                if (!panelOpen || panel == null || panel.getVisibility() != View.VISIBLE) return;
                if ("Pista de audio".equals(panelScreen)) showAudioPanel();
                else if ("Subtítulos".equals(panelScreen)) showSubtitlePanel();
                else if ("Calidad".equals(panelScreen)) showQualityPanel();
            }
        });
        applyDefaultTracks();
        player.setMediaItem(buildMediaItem(currentUrl, mediaId, isLive));
        player.prepare();
        player.setPlayWhenReady(true);

        updateLiveChrome();
        updatePlayState();
        updateBuffering();

        dialog.setContentView(root);
        dialog.setCancelable(true);
        dialog.setOnKeyListener((d, keyCode, event) -> handleKey(keyCode, event));
        dialog.setOnDismissListener(d -> closeInternal());
        dialog.show();

        Window window = dialog.getWindow();
        if (window != null) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            WindowCompat.setDecorFitsSystemWindows(window, false);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            controller.hide(WindowInsetsCompat.Type.systemBars());
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }

        showControls();
        playButton.requestFocus();
        handler.removeCallbacks(progressRunnable);
        handler.post(progressRunnable);
    }

    private void buildErrorBox() {
        errorBox = new LinearLayout(getContext());
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setPadding(dp(28), dp(24), dp(28), dp(24));
        errorBox.setBackground(roundRect(0xEE171D23, 16));
        errorBox.setVisibility(View.GONE);

        errorMessage = new TextView(getContext());
        errorMessage.setTextColor(C_TEXT);
        errorMessage.setTextSize(17f);
        errorMessage.setGravity(Gravity.CENTER);
        errorBox.addView(errorMessage, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout actions = new LinearLayout(getContext());
        actions.setGravity(Gravity.CENTER);
        actions.setPadding(0, dp(16), 0, 0);

        errorRetry = accentButton("Reintentar");
        errorRetry.setOnClickListener(v -> retryPlayback());
        actions.addView(errorRetry, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(48)));

        errorExit = textButton("Salir");
        errorExit.setBackground(stateBackground(C_LINE, C_ACCENT_SOFT, 12));
        errorExit.setOnClickListener(v -> closeInternal());
        LinearLayout.LayoutParams exitLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(48));
        exitLp.setMargins(dp(10), 0, 0, 0);
        actions.addView(errorExit, exitLp);

        errorBox.addView(actions, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        root.addView(errorBox, new FrameLayout.LayoutParams(dp(440), LinearLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
    }

    // ---------- Teclado / mando ----------

    private boolean handleKey(int keyCode, KeyEvent event) {
        if (event.getAction() != KeyEvent.ACTION_DOWN) return false;
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (panelOpen) {
                closePanel();
                return true;
            }
            closeInternal();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            openPanel();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY
                || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
            togglePlay();
            return true;
        }
        if (panelOpen) {
            return false;
        }
        if (errorVisible) {
            if (dialog != null && !isDescendant(dialog.getCurrentFocus(), errorBox) && errorRetry != null) {
                errorRetry.requestFocus();
                return isNavKey(keyCode);
            }
            return false;
        }
        if (!controlsVisible) {
            if (isLive && (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_DPAD_DOWN)) {
                requestZap(keyCode == KeyEvent.KEYCODE_DPAD_UP ? -1 : 1);
                return true;
            }
            if (isNavKey(keyCode)) {
                showControls();
                focusDefaultControl();
                return true;
            }
            showControls();
            return false;
        }
        scheduleHide();
        if (!hasControlFocus()) {
            focusDefaultControl();
            if (isNavKey(keyCode)) return true;
        }
        return false;
    }

    private boolean isNavKey(int keyCode) {
        return keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER
                || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
                || keyCode == KeyEvent.KEYCODE_SPACE
                || keyCode == KeyEvent.KEYCODE_DPAD_UP
                || keyCode == KeyEvent.KEYCODE_DPAD_DOWN
                || keyCode == KeyEvent.KEYCODE_DPAD_LEFT
                || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT;
    }

    private void requestZap(int direction) {
        JSObject payload = new JSObject();
        payload.put("direction", direction < 0 ? "prev" : "next");
        notifyListeners("zap", payload);
        showControls();
    }

    // ---------- Reproducción ----------

    private void togglePlay() {
        if (player == null) return;
        player.setPlayWhenReady(!player.getPlayWhenReady());
        updatePlayState();
        showControls();
    }

    private void seekBy(long deltaMs) {
        if (player == null || isLive) return;
        long dur = player.getDuration();
        long target = Math.max(0, player.getCurrentPosition() + deltaMs);
        if (dur > 0) target = Math.min(dur, target);
        pendingSeekMs = -1L;
        seeking = false;
        handler.removeCallbacks(seekApplyRunnable);
        player.seekTo(target);
        showControls();
    }

    private boolean handleSeekBarKey(int keyCode, KeyEvent event) {
        boolean actionDown = event.getAction() == KeyEvent.ACTION_DOWN;
        boolean actionUp = event.getAction() == KeyEvent.ACTION_UP;
        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
            if (actionDown) {
                if (player == null || isLive) return true;
                if (event.getRepeatCount() == 0) {
                    queueSeek(keyCode == KeyEvent.KEYCODE_DPAD_RIGHT ? SEEK_STEP_MS : -SEEK_STEP_MS);
                } else {
                    scheduleSeekApply(SEEK_HOLD_FALLBACK_MS);
                }
            } else if (actionUp && pendingSeekMs >= 0) {
                scheduleSeekApply(SEEK_APPLY_DELAY_MS);
            }
            return true;
        }
        if (actionDown && (keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER
                || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)) {
            if (pendingSeekMs >= 0) applyPendingSeek();
            else togglePlay();
            return true;
        }
        return false;
    }

    private void queueSeek(long deltaMs) {
        if (player == null || isLive) return;
        long dur = player.getDuration();
        if (dur <= 0) return;
        long base = pendingSeekMs >= 0 ? pendingSeekMs : player.getCurrentPosition();
        long target = Math.max(0, Math.min(dur, base + deltaMs));
        pendingSeekMs = target;
        seeking = true;
        seekBar.setProgress((int) Math.min(1000, Math.round(target * 1000.0 / dur)));
        timeView.setTextColor(C_ACCENT);
        timeView.setText(formatTime(target) + "  /  " + formatTime(dur));
        String arrow = deltaMs >= 0 ? "▶ +" : "◀ -";
        String step = arrow + (Math.abs(deltaMs) / 1000) + " s";
        if (target == base) {
            step = deltaMs < 0 ? "Inicio del video" : "Final del video";
        }
        seekHint.setText(step + "   ·   Ir a " + formatTime(target));
        seekHint.setTextColor(C_ACCENT);
        seekHint.setVisibility(View.VISIBLE);
        scheduleHide();
        scheduleSeekApply(SEEK_HOLD_FALLBACK_MS);
    }

    private final Runnable seekApplyRunnable = () -> applyPendingSeek();

    private void scheduleSeekApply(long delayMs) {
        handler.removeCallbacks(seekApplyRunnable);
        if (pendingSeekMs >= 0) handler.postDelayed(seekApplyRunnable, delayMs);
    }

    private void applyPendingSeek() {
        handler.removeCallbacks(seekApplyRunnable);
        long target = pendingSeekMs;
        pendingSeekMs = -1L;
        seeking = false;
        if (timeView != null) timeView.setTextColor(C_TEXT);
        if (player != null && !isLive && target >= 0) {
            player.seekTo(target);
            long dur = player.getDuration();
            if (dur > 0 && seekBar != null && timeView != null) {
                seekBar.setProgress((int) Math.min(1000, Math.round(target * 1000.0 / dur)));
                timeView.setText(formatTime(target) + "  /  " + formatTime(dur));
            }
            lastSave = 0L;
        }
        refreshSeekHint();
        if (controlsVisible) scheduleHide();
    }

    private void refreshSeekHint() {
        if (seekHint == null) return;
        if (isLive) {
            seekHint.setVisibility(View.GONE);
            return;
        }
        if (seekBar != null && seekBar.hasFocus() && pendingSeekMs < 0) {
            seekHint.setText("◀ " + (SEEK_STEP_MS / 1000) + " s   ▶ " + (SEEK_STEP_MS / 1000)
                    + " s   ·   Izquierda / derecha para mover");
            seekHint.setTextColor(C_MUTE);
            seekHint.setVisibility(View.VISIBLE);
        } else if (pendingSeekMs < 0) {
            seekHint.setVisibility(View.INVISIBLE);
        }
    }

    private void retryPlayback() {
        hideError();
        if (player == null) return;
        player.prepare();
        player.setPlayWhenReady(true);
        showControls();
    }

    private MediaItem buildMediaItem(String url, String id, boolean live) {
        return new MediaItem.Builder()
                .setUri(Uri.parse(url))
                .setMediaId(id == null ? url : id)
                .build();
    }

    private long resumePosition(String id, boolean live) {
        if (live || id == null || id.isEmpty()) return 0L;
        long saved = prefs().getLong("pos_" + id, 0L);
        return saved > 30000L ? saved : 0L;
    }

    private void applyDefaultTracks() {
        audioGroup = null;
        audioIndex = -1;
        textGroup = null;
        textIndex = -1;
        videoGroup = null;
        videoIndex = -1;
        textDisabled = true;
        currentSpeed = 1f;
        if (player == null) return;
        player.setPlaybackSpeed(1f);
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                .setPreferredAudioLanguages("es-MX", "es-419", "es")
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                .build());
    }

    // ---------- Estado visual ----------

    private void updateLiveChrome() {
        if (liveBadge == null) return;
        liveBadge.setVisibility(isLive ? View.VISIBLE : View.GONE);
        seekBar.setVisibility(isLive ? View.GONE : View.VISIBLE);
        if (seekHint != null) seekHint.setVisibility(isLive ? View.GONE : View.INVISIBLE);
        timeView.setVisibility(isLive ? View.GONE : View.VISIBLE);
        rewindButton.setVisibility(isLive ? View.GONE : View.VISIBLE);
        forwardButton.setVisibility(isLive ? View.GONE : View.VISIBLE);
        prevChannel.setVisibility(isLive ? View.VISIBLE : View.GONE);
        nextChannel.setVisibility(isLive ? View.VISIBLE : View.GONE);
    }

    private void updatePlayState() {
        if (playButton == null || centerPlay == null) return;
        boolean playWhenReady = player != null && player.getPlayWhenReady();
        int icon = playWhenReady ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play;
        playButton.setImageResource(icon);
        playButton.setContentDescription(playWhenReady ? "Pausar" : "Reproducir");
        centerPlay.setImageResource(icon);
        centerPlay.setVisibility(!playWhenReady && controlsVisible ? View.VISIBLE : View.GONE);
    }

    private void updateBuffering() {
        if (buffering == null || player == null) return;
        boolean show = player.getPlaybackState() == Player.STATE_BUFFERING && !errorVisible;
        int visibility = show ? View.VISIBLE : View.GONE;
        if (buffering.getVisibility() != visibility) buffering.setVisibility(visibility);
    }

    private final Runnable progressRunnable = new Runnable() {
        @Override
        public void run() {
            updateProgress();
            if (dialog != null && dialog.isShowing()) {
                long delayMs = isLive ? 5000 : (controlsVisible ? 1000 : 2500);
                handler.postDelayed(this, delayMs);
            }
        }
    };

    private void updateProgress() {
        if (player == null || isLive) return;
        if (controlsVisible) {
            long pos = Math.max(0, player.getCurrentPosition());
            long dur = player.getDuration();
            if (dur > 0) {
                if (!seeking) seekBar.setProgress((int) Math.min(1000, pos * 1000 / dur));
                timeView.setText(formatTime(pos) + "  /  " + formatTime(dur));
            }
        }
        long now = SystemClock.elapsedRealtime();
        if (!isLive && now - lastSave > 10000) {
            lastSave = now;
            savePosition();
        }
        notifyPlaybackProgress(false);
    }

    private void notifyPlaybackProgress(boolean force) {
        if (player == null || isLive || mediaId == null || mediaId.isEmpty()) return;
        long duration = player.getDuration();
        if (duration <= 0) return;
        long now = SystemClock.elapsedRealtime();
        if (!force && now - lastProgressNotify < 5000) return;
        lastProgressNotify = now;
        JSObject payload = new JSObject();
        payload.put("channelId", mediaId);
        payload.put("positionMs", Math.max(0L, player.getCurrentPosition()));
        payload.put("durationMs", duration);
        notifyListeners("playbackProgress", payload);
    }

    private String formatTime(long ms) {
        if (ms < 0) ms = 0;
        long total = ms / 1000;
        long h = total / 3600;
        long m = (total % 3600) / 60;
        long s = total % 60;
        if (h > 0) return String.format(Locale.getDefault(), "%d:%02d:%02d", h, m, s);
        return String.format(Locale.getDefault(), "%d:%02d", m, s);
    }

    // ---------- Autoocultado de controles ----------

    private final Runnable hideRunnable = () -> hideControls(false);

    private void scheduleHide() {
        handler.removeCallbacks(hideRunnable);
        if (player != null && player.getPlayWhenReady() && !panelOpen && !errorVisible) {
            handler.postDelayed(hideRunnable, 4000);
        }
    }

    private void showControls() {
        if (root == null) return;
        boolean wasHidden = !controlsVisible;
        controlsVisible = true;
        if (!panelOpen) {
            if (topBar != null) topBar.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
            if (bottomBar != null) bottomBar.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
            if (centerPlay != null) centerPlay.setFocusable(true);
            root.setFocusable(false);
        }
        setChromeVisibility(View.VISIBLE);
        updatePlayState();
        updateProgress();
        if ((wasHidden || !hasControlFocus()) && !panelOpen && !errorVisible) {
            focusDefaultControl();
        }
        scheduleHide();
    }

    private void hideControls(boolean force) {
        if (root == null) return;
        if (!force && (panelOpen || errorVisible)) return;
        if (!force && player != null && !player.getPlayWhenReady()) return;
        controlsVisible = false;
        if (topBar != null) topBar.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        if (bottomBar != null) bottomBar.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        if (centerPlay != null) centerPlay.setFocusable(false);
        setChromeVisibility(View.GONE);
        if (!panelOpen) {
            root.setFocusable(true);
            root.requestFocus();
        }
    }

    private void focusDefaultControl() {
        if (dialog == null || panelOpen || errorVisible) return;
        View target = playButton != null && playButton.getVisibility() == View.VISIBLE
                ? playButton
                : (centerPlay != null && centerPlay.getVisibility() == View.VISIBLE ? centerPlay : null);
        if (target == null) return;
        target.requestFocus();
        target.post(() -> {
            if (dialog != null && controlsVisible && !panelOpen && !errorVisible && !hasControlFocus()) {
                target.requestFocus();
            }
        });
    }

    private boolean hasControlFocus() {
        if (dialog == null) return false;
        View focused = dialog.getCurrentFocus();
        if (focused == null || focused == root || focused == playerView) return false;
        return isDescendant(focused, topBar) || isDescendant(focused, bottomBar) || focused == centerPlay;
    }

    private boolean isDescendant(View view, View container) {
        if (view == null || container == null) return false;
        if (view == container) return true;
        Object parent = view.getParent();
        while (parent instanceof View) {
            if (parent == container) return true;
            parent = ((View) parent).getParent();
        }
        return false;
    }

    private void setChromeVisibility(int visibility) {
        topShade.setVisibility(visibility);
        topBar.setVisibility(visibility);
        bottomShade.setVisibility(visibility);
        bottomBar.setVisibility(visibility);
        if (visibility == View.GONE && centerPlay != null) centerPlay.setVisibility(View.GONE);
    }

    private void toggleControls() {
        if (controlsVisible) hideControls(true);
        else {
            showControls();
            focusDefaultControl();
        }
    }

    // ---------- Panel de ajustes ----------

    private void openPanel() {
        if (root == null || panel == null || panelOpen) return;
        panelOpen = true;
        handler.removeCallbacks(hideRunnable);
        topBar.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        bottomBar.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        centerPlay.setFocusable(false);
        root.setFocusable(false);
        panelScrim.setVisibility(View.VISIBLE);
        panel.setVisibility(View.VISIBLE);
        showControls();
        showPanelRoot();
    }

    private void closePanel() {
        if (!panelOpen && panel != null && panel.getVisibility() != View.VISIBLE) return;
        panelOpen = false;
        panelScreen = "";
        if (panelScrim != null) panelScrim.setVisibility(View.GONE);
        if (panel != null) panel.setVisibility(View.GONE);
        if (topBar != null) topBar.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        if (bottomBar != null) bottomBar.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        if (centerPlay != null) centerPlay.setFocusable(true);
        showControls();
        focusDefaultControl();
    }

    private void showPanelRoot() {
        if (player == null) return;
        List<Option> options = new ArrayList<>();
        options.add(new Option("Audio", currentAudioLabel(), false, this::showAudioPanel));
        options.add(new Option("Subtítulos", currentSubtitleLabel(), false, this::showSubtitlePanel));
        options.add(new Option("Calidad", currentQualityLabel(), false, this::showQualityPanel));
        if (!isLive) options.add(new Option("Velocidad", speedLabel(), false, this::showSpeedPanel));
        options.add(new Option("Pantalla", screenLabel(), false, this::showScreenPanel));
        renderPanel("Ajustes", options, 0, true);
    }

    private void renderPanel(String title, List<Option> options, int depth, boolean showExit) {
        if (panel == null) return;
        panelScreen = title;
        panel.removeAllViews();

        LinearLayout header = new LinearLayout(getContext());
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);

        if (depth > 0) {
            ImageButton back = iconButton(android.R.drawable.ic_menu_revert, "Volver");
            back.setOnClickListener(v -> showPanelRoot());
            header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }

        TextView heading = new TextView(getContext());
        heading.setText(title);
        heading.setTextColor(C_TEXT);
        heading.setTextSize(22f);
        heading.setSingleLine(true);
        heading.setEllipsize(TextUtils.TruncateAt.END);
        heading.setPadding(dp(8), 0, dp(8), 0);
        header.addView(heading, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        ImageButton close = iconButton(android.R.drawable.ic_menu_close_clear_cancel, "Cerrar ajustes");
        close.setOnClickListener(v -> closePanel());
        header.addView(close, new LinearLayout.LayoutParams(dp(48), dp(48)));

        LinearLayout.LayoutParams headerLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        headerLp.setMargins(0, 0, 0, dp(12));
        panel.addView(header, headerLp);

        ScrollView scroll = new ScrollView(getContext());
        panelRows = new LinearLayout(getContext());
        panelRows.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(panelRows, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        panel.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        View selectedRow = null;
        for (Option option : options) {
            View row = panelRow(option, depth);
            panelRows.addView(row);
            if (option.selected && selectedRow == null) selectedRow = row;
        }

        if (showExit) {
            Button exit = textButton("Salir del reproductor");
            exit.setTextColor(0xFFFF8A80);
            exit.setBackground(stateBackground(Color.TRANSPARENT, C_ACCENT_SOFT, 12));
            exit.setOnClickListener(v -> closeInternal());
            LinearLayout.LayoutParams exitLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
            exitLp.setMargins(0, dp(12), 0, 0);
            panel.addView(exit, exitLp);
        }

        View target = selectedRow != null ? selectedRow : panelRows.getChildAt(0);
        if (target != null) target.requestFocus();
    }

    private View panelRow(Option option, int depth) {
        LinearLayout row = new LinearLayout(getContext());
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(16), 0, dp(16), 0);
        row.setFocusable(true);
        row.setClickable(true);
        row.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        row.setBackground(stateBackground(option.selected ? C_ROW_ACTIVE : C_ROW, C_ACCENT_SOFT, 10));

        TextView label = new TextView(getContext());
        label.setText(option.label);
        label.setTextColor(option.selected ? C_ACCENT : C_TEXT);
        label.setTextSize(17f);
        label.setSingleLine(true);
        label.setEllipsize(TextUtils.TruncateAt.END);
        row.addView(label, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        String trailing = option.selected ? "✓" : option.state;
        if (trailing != null && !trailing.isEmpty()) {
            TextView state = new TextView(getContext());
            state.setText(trailing);
            state.setTextColor(option.selected ? C_ACCENT : C_MUTE);
            state.setTextSize(option.selected ? 18f : 14f);
            state.setPadding(dp(10), 0, 0, 0);
            row.addView(state);
        } else if (depth == 0) {
            TextView chevron = new TextView(getContext());
            chevron.setText("›");
            chevron.setTextColor(C_MUTE);
            chevron.setTextSize(20f);
            chevron.setPadding(dp(10), 0, 0, 0);
            row.addView(chevron);
        }

        if (option.action != null) row.setOnClickListener(v -> option.action.run());
        else row.setClickable(false);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(58));
        lp.setMargins(0, 0, 0, dp(8));
        row.setLayoutParams(lp);
        return row;
    }

    // ---------- Submenús de pistas ----------

    private List<TrackRef> trackRefs(int type) {
        List<TrackRef> refs = new ArrayList<>();
        if (player == null) return refs;
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (group.isTrackSupported(i)) {
                    refs.add(new TrackRef(group, i, group.getTrackFormat(i)));
                }
            }
        }
        return refs;
    }

    private boolean isAudioSelected(TrackRef ref) {
        return audioIndex >= 0
                && audioGroup == ref.group.getMediaTrackGroup()
                && audioIndex == ref.index;
    }

    private boolean isTextSelected(TrackRef ref) {
        if (textDisabled) return false;
        if (textIndex >= 0) {
            return textGroup == ref.group.getMediaTrackGroup() && textIndex == ref.index;
        }
        return ref.group.isTrackSelected(ref.index);
    }

    private void showAudioPanel() {
        if (player == null) {
            showPanelRoot();
            return;
        }
        List<Option> options = new ArrayList<>();
        options.add(new Option("Automática", null, audioIndex < 0, this::selectAutoAudio));
        List<TrackRef> refs = trackRefs(C.TRACK_TYPE_AUDIO);
        for (TrackRef ref : refs) {
            options.add(new Option(trackLabel(ref.format, "Audio", ref.index), null,
                    isAudioSelected(ref), () -> selectAudio(ref)));
        }
        if (refs.isEmpty()) {
            options.add(new Option("Sin pistas de audio detectadas", null, false, null));
        }
        renderPanel("Pista de audio", options, 1, false);
    }

    private void selectAudio(TrackRef ref) {
        if (player == null) return;
        audioGroup = ref.group.getMediaTrackGroup();
        audioIndex = ref.index;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                .setOverrideForType(new TrackSelectionOverride(audioGroup, Collections.singletonList(ref.index)))
                .build());
        showAudioPanel();
    }

    private void selectAutoAudio() {
        if (player == null) return;
        audioGroup = null;
        audioIndex = -1;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                .build());
        showAudioPanel();
    }

    private void showSubtitlePanel() {
        if (player == null) {
            showPanelRoot();
            return;
        }
        List<Option> options = new ArrayList<>();
        options.add(new Option("Desactivados", null, textDisabled, () -> {
            textDisabled = true;
            textGroup = null;
            textIndex = -1;
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .build());
            showSubtitlePanel();
        }));
        List<TrackRef> refs = trackRefs(C.TRACK_TYPE_TEXT);
        for (TrackRef ref : refs) {
            options.add(new Option(trackLabel(ref.format, "Subtítulos", ref.index), null,
                    !textDisabled && isTextSelected(ref), () -> selectSubtitle(ref)));
        }
        if (refs.isEmpty()) {
            options.add(new Option("Este contenido no incluye subtítulos.", null, false, null));
        }
        renderPanel("Subtítulos", options, 1, false);
    }

    private void selectSubtitle(TrackRef ref) {
        if (player == null) return;
        textDisabled = false;
        textGroup = ref.group.getMediaTrackGroup();
        textIndex = ref.index;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                .setOverrideForType(new TrackSelectionOverride(textGroup, Collections.singletonList(ref.index)))
                .build());
        showSubtitlePanel();
    }

    private void showQualityPanel() {
        if (player == null) {
            showPanelRoot();
            return;
        }
        List<Option> options = new ArrayList<>();
        options.add(new Option("Automática", qualityHint(), videoIndex < 0, this::selectAutoQuality));
        for (TrackRef ref : trackRefs(C.TRACK_TYPE_VIDEO)) {
            boolean selected = videoIndex >= 0
                    && ref.group.getMediaTrackGroup() == videoGroup
                    && ref.index == videoIndex;
            options.add(new Option(trackLabel(ref.format, "Calidad", ref.index), null, selected,
                    () -> selectQuality(ref)));
        }
        renderPanel("Calidad", options, 1, false);
    }

    private void selectQuality(TrackRef ref) {
        if (player == null) return;
        videoGroup = ref.group.getMediaTrackGroup();
        videoIndex = ref.index;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                .setOverrideForType(new TrackSelectionOverride(videoGroup, Collections.singletonList(ref.index)))
                .build());
        showQualityPanel();
    }

    private void selectAutoQuality() {
        if (player == null) return;
        videoGroup = null;
        videoIndex = -1;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                .build());
        showQualityPanel();
    }

    private void showSpeedPanel() {
        if (player == null) {
            showPanelRoot();
            return;
        }
        List<Option> options = new ArrayList<>();
        for (float speed : SPEEDS) {
            boolean selected = Math.abs(currentSpeed - speed) < 0.01f;
            options.add(new Option(speedLabel(speed), null, selected, () -> {
                currentSpeed = speed;
                if (player != null) player.setPlaybackSpeed(speed);
                showSpeedPanel();
            }));
        }
        renderPanel("Velocidad", options, 1, false);
    }

    private void showScreenPanel() {
        List<Option> options = new ArrayList<>();
        options.add(new Option("Ajustar", "Mantiene la proporción",
                resizeMode == AspectRatioFrameLayout.RESIZE_MODE_FIT,
                () -> setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT)));
        options.add(new Option("Rellenar", "Ocupa toda la pantalla",
                resizeMode == AspectRatioFrameLayout.RESIZE_MODE_FILL,
                () -> setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL)));
        options.add(new Option("Zoom", "Recorta los bordes",
                resizeMode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
                () -> setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM)));
        renderPanel("Pantalla", options, 1, false);
    }

    private void setResizeMode(int mode) {
        resizeMode = mode;
        prefs().edit().putInt("resize", mode).apply();
        if (playerView != null) playerView.setResizeMode(mode);
        showScreenPanel();
    }

    // ---------- Etiquetas de estado ----------

    private String currentAudioLabel() {
        if (audioIndex < 0) return "Automática";
        for (TrackRef ref : trackRefs(C.TRACK_TYPE_AUDIO)) {
            if (isAudioSelected(ref)) return trackLabel(ref.format, "Audio", ref.index);
        }
        return "Automática";
    }

    private String currentSubtitleLabel() {
        if (textDisabled) return "Desactivados";
        for (TrackRef ref : trackRefs(C.TRACK_TYPE_TEXT)) {
            if (isTextSelected(ref)) return trackLabel(ref.format, "Subtítulos", ref.index);
        }
        return "Desactivados";
    }

    private String currentQualityLabel() {
        if (videoIndex >= 0) {
            for (TrackRef ref : trackRefs(C.TRACK_TYPE_VIDEO)) {
                if (ref.group.getMediaTrackGroup() == videoGroup && ref.index == videoIndex) {
                    return trackLabel(ref.format, "Calidad", ref.index);
                }
            }
            return "Manual";
        }
        String hint = qualityHint();
        return hint == null ? "Automática" : "Automática · " + hint;
    }

    private String qualityHint() {
        if (player == null) return null;
        Format format = player.getVideoFormat();
        if (format != null && format.height > 0) return format.height + "p";
        return null;
    }

    private String speedLabel() {
        return speedLabel(currentSpeed);
    }

    private String speedLabel(float speed) {
        String value = speed == Math.round(speed)
                ? String.valueOf((int) speed)
                : String.format(Locale.getDefault(), "%.2f", speed)
                        .replaceAll("0+$", "")
                        .replaceAll("[.,]$", "");
        return value + "×";
    }

    private String screenLabel() {
        if (resizeMode == AspectRatioFrameLayout.RESIZE_MODE_FILL) return "Rellenar";
        if (resizeMode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM) return "Zoom";
        return "Ajustar";
    }

    private String trackLabel(Format format, String kind, int index) {
        if ("Calidad".equals(kind)) {
            if (format.height > 0) return format.height + "p";
            if (format.bitrate > 0) return Math.round(format.bitrate / 1000f) + " kbps";
            return "Nivel " + (index + 1);
        }
        String language = languageName(format.language);
        if (language != null) return language;
        if (format.label != null && !format.label.isEmpty()) return format.label;
        return kind + " " + (index + 1);
    }

    private String languageName(String language) {
        if (language == null || language.isEmpty() || "und".equalsIgnoreCase(language)) return null;
        try {
            Locale locale = Locale.forLanguageTag(language);
            String name = locale.getDisplayLanguage(new Locale("es"));
            if (name != null && !name.isEmpty() && !name.equalsIgnoreCase(language)) {
                return name.substring(0, 1).toUpperCase() + name.substring(1);
            }
        } catch (Exception ignored) {
            // Se usa el código original.
        }
        return language;
    }

    // ---------- Error ----------

    private String spanishError(PlaybackException error) {
        int code = error.errorCode;
        if (code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
                || code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT) {
            return "No hay conexión con el servidor del contenido.";
        }
        if (code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS) {
            return "El servidor rechazó la solicitud del contenido.";
        }
        if (code == PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND) {
            return "El contenido no está disponible en el servidor.";
        }
        if (code == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED
                || code == PlaybackException.ERROR_CODE_DECODING_FAILED) {
            return "El dispositivo no puede decodificar este formato.";
        }
        if (code == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED
                || code == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
                || code == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED
                || code == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED) {
            return "El formato del contenido no es compatible.";
        }
        return "No se pudo reproducir este contenido.";
    }

    private void showError(String message) {
        if (errorBox == null) return;
        errorVisible = true;
        errorMessage.setText(message);
        errorBox.setVisibility(View.VISIBLE);
        if (buffering != null) buffering.setVisibility(View.GONE);
        if (player != null) player.setPlayWhenReady(false);
        showControls();
        if (errorRetry != null) errorRetry.requestFocus();
        JSObject payload = new JSObject();
        payload.put("message", message);
        notifyListeners("playerError", payload);
    }

    private void hideError() {
        if (errorBox == null) return;
        errorVisible = false;
        errorBox.setVisibility(View.GONE);
    }

    // ---------- Utilidades ----------

    private String safeTitle(String title) {
        if (title == null || title.trim().isEmpty()) return "Reproduciendo";
        return title.trim();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("iptv_player", Context.MODE_PRIVATE);
    }

    private void loadResizeMode() {
        resizeMode = prefs().getInt("resize", AspectRatioFrameLayout.RESIZE_MODE_FIT);
    }

    private void savePosition() {
        if (player == null || isLive || mediaId == null || mediaId.isEmpty()) return;
        try {
            long pos = player.getCurrentPosition();
            long dur = player.getDuration();
            if (dur > 0 && pos >= dur - 15000) {
                prefs().edit().remove("pos_" + mediaId).apply();
            } else if (pos > 5000) {
                prefs().edit().putLong("pos_" + mediaId, pos).apply();
            }
        } catch (Exception ignored) {
            // Si el reproductor ya se liberó no hay nada que guardar.
        }
    }

    private void closeInternal() {
        handler.removeCallbacksAndMessages(null);
        notifyPlaybackProgress(true);
        savePosition();
        if (player != null) {
            player.release();
            player = null;
        }
        Dialog current = dialog;
        dialog = null;
        panelOpen = false;
        controlsVisible = false;
        errorVisible = false;
        seeking = false;
        pendingSeekMs = -1L;
        resumeChecked = false;
        currentSpeed = 1f;
        if (current != null) {
            current.setOnDismissListener(null);
            current.dismiss();
            JSObject payload = new JSObject();
            payload.put("closed", true);
            notifyListeners("playerClosed", payload);
        }
        topBar = null;
        bottomBar = null;
        panel = null;
        panelRows = null;
        root = null;
        playerView = null;
        seekBar = null;
        seekHint = null;
        timeView = null;
        titleView = null;
        liveBadge = null;
        buffering = null;
        errorBox = null;
        errorMessage = null;
        errorRetry = null;
        errorExit = null;
        topShade = null;
        bottomShade = null;
        panelScrim = null;
        centerPlay = null;
        playButton = null;
        rewindButton = null;
        forwardButton = null;
        prevChannel = null;
        nextChannel = null;
    }

    private FrameLayout.LayoutParams match() {
        return new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT);
    }

    private int dp(int value) {
        return Math.round(value * getContext().getResources().getDisplayMetrics().density);
    }

    private Drawable roundRect(int color, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        return drawable;
    }

    private Drawable panelBackground() {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(C_PANEL);
        drawable.setCornerRadii(new float[]{
                dp(18), dp(18), 0, 0, 0, 0, dp(18), dp(18)
        });
        return drawable;
    }

    private Drawable stateBackground(int normal, int focused, int radiusDp) {
        StateListDrawable drawable = new StateListDrawable();
        drawable.addState(new int[]{android.R.attr.state_focused}, roundRect(focused, radiusDp));
        drawable.addState(new int[]{}, roundRect(normal, radiusDp));
        return drawable;
    }

    private void styleSeekBar(boolean focused) {
        if (seekBar == null) return;
        seekBar.setProgressDrawable(seekProgressDrawable(focused));
        seekBar.setThumb(seekThumbDrawable(focused));
        seekBar.invalidate();
    }

    private Drawable seekProgressDrawable(boolean focused) {
        int heightDp = focused ? 12 : 8;
        GradientDrawable background = new GradientDrawable();
        background.setShape(GradientDrawable.RECTANGLE);
        background.setColor(focused ? 0xFF666666 : 0xFF3D3D3D);
        background.setCornerRadius(dp(heightDp) / 2f);
        background.setSize(0, dp(heightDp));

        GradientDrawable fill = new GradientDrawable();
        fill.setShape(GradientDrawable.RECTANGLE);
        fill.setColor(focused ? 0xFFFF3B46 : C_ACCENT);
        fill.setCornerRadius(dp(heightDp) / 2f);
        fill.setSize(0, dp(heightDp));

        ClipDrawable clip = new ClipDrawable(fill, Gravity.START, ClipDrawable.HORIZONTAL);
        LayerDrawable layers = new LayerDrawable(new Drawable[]{background, clip});
        layers.setId(0, android.R.id.background);
        layers.setId(1, android.R.id.progress);
        return layers;
    }

    private Drawable seekThumbDrawable(boolean focused) {
        int size = dp(focused ? 30 : 22);
        GradientDrawable thumb = new GradientDrawable();
        thumb.setShape(GradientDrawable.OVAL);
        thumb.setSize(size, size);
        if (focused) {
            thumb.setColor(0xFFFFFFFF);
            thumb.setStroke(dp(5), C_ACCENT);
        } else {
            thumb.setColor(0xFFE0E0E0);
        }
        return thumb;
    }

    private ImageButton iconButton(int resId, String description) {
        ImageButton button = new ImageButton(getContext());
        button.setImageResource(resId);
        button.setColorFilter(C_TEXT);
        button.setScaleType(ImageView.ScaleType.FIT_CENTER);
        button.setBackground(stateBackground(Color.TRANSPARENT, C_ACCENT_SOFT, 12));
        button.setPadding(dp(8), dp(8), dp(8), dp(8));
        button.setFocusable(true);
        button.setContentDescription(description);
        return button;
    }

    private Button textButton(String text) {
        Button button = new Button(getContext());
        button.setText(text);
        button.setAllCaps(false);
        button.setTextColor(C_TEXT);
        button.setTextSize(16f);
        button.setBackground(stateBackground(Color.TRANSPARENT, C_ACCENT_SOFT, 12));
        button.setFocusable(true);
        return button;
    }

    private Button accentButton(String text) {
        Button button = textButton(text);
        button.setTextColor(C_BG);
        button.setBackground(stateBackground(C_ACCENT, 0xFFFFD37A, 12));
        return button;
    }
}
