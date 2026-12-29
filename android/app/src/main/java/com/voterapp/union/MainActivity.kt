package com.voterapp.union

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var printWebView: WebView? = null
    private lateinit var progressBar: ProgressBar
    private lateinit var swipeRefreshLayout: SwipeRefreshLayout
    private lateinit var errorView: View
    private lateinit var btnRetry: Button

    private lateinit var assetLoader: WebViewAssetLoader

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var doubleBackToExitPressedOnce = false
    private var pendingApkFile: File? = null
    @Volatile private var awaitingInstallPermissionFile: File? = null
    private var notifiedUpdateVersion: String? = null

    // Built-In In-App APK Download Manager state
    private val activeDownloadCancelled = AtomicBoolean(false)
    private var activeDownloadThread: Thread? = null
    @Volatile private var dlStatus: String = "idle"
    @Volatile private var dlVersion: String = ""
    @Volatile private var dlUrl: String = ""
    @Volatile private var dlBytes: Long = 0L
    @Volatile private var dlTotal: Long = 0L
    @Volatile private var dlPercent: Int = 0
    @Volatile private var dlSpeedBps: Long = 0L
    @Volatile private var dlError: String = ""
    @Volatile private var dlFileName: String = ""

    // Standard SPP UUID for Bluetooth Thermal Printers + Non-Blocking Background Executor
    private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private val btLock = Any()
    private val btExecutor = Executors.newSingleThreadExecutor()
    private var activeBtSocket: BluetoothSocket? = null
    private var activeBtDevice: BluetoothDevice? = null
    @Volatile private var isBtReceiverRegistered = false
    @Volatile private var pendingBondRequestId: String? = null
    @Volatile private var pendingBondAddress: String? = null

    // Enhanced Native Bengali Voice Search (In-app streaming SpeechRecognizer + System fallback)
    private var speechRecognizer: SpeechRecognizer? = null
    private var isSpeechRecognizerListening: Boolean = false
    private var pendingVoiceLang: String = "bn-BD"
    private var lastVoiceRmsEmitMs: Long = 0L

    // WebViewAssetLoader serves assets from secure HTTPS origin to enable ES Modules & CORS without blank screen
    private val localAppUrl = "https://appassets.androidplatform.net/assets/public/index.html"
    private val defaultLiveUrl = "https://rahatshari.github.io/hoglabunia-union-voter/"

    // 1-Tap In-App Bluetooth Enable Launcher
    @SuppressLint("MissingPermission")
    private val enableBluetoothLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val enabled = getBluetoothAdapter()?.isEnabled == true
        dispatchJsCustomEvent(
            "voter_bt_state_changed",
            JSONObject().put("enabled", enabled)
        )
        dispatchJsSimpleEvent("voter_bt_permissions_updated")
    }

    // Real-time BroadcastReceiver for Bluetooth Scan, Pairing, Adapter Power & Live ACL Disconnects
    private val bluetoothEventReceiver = object : BroadcastReceiver() {
        @SuppressLint("MissingPermission")
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            try {
                when (action) {
                    BluetoothAdapter.ACTION_STATE_CHANGED -> {
                        val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                        val enabled = state == BluetoothAdapter.STATE_ON
                        if (state == BluetoothAdapter.STATE_OFF || state == BluetoothAdapter.STATE_TURNING_OFF) {
                            synchronized(btLock) {
                                try {
                                    activeBtSocket?.close()
                                } catch (ignored: Exception) {}
                                activeBtSocket = null
                                activeBtDevice = null
                            }
                            dispatchJsCustomEvent(
                                "voter_bt_connection_changed",
                                JSONObject().put("connected", false)
                            )
                        }
                        if (state == BluetoothAdapter.STATE_ON || state == BluetoothAdapter.STATE_OFF) {
                            dispatchJsCustomEvent(
                                "voter_bt_state_changed",
                                JSONObject().put("enabled", enabled)
                            )
                        }
                    }

                    BluetoothAdapter.ACTION_DISCOVERY_STARTED -> {
                        dispatchJsCustomEvent(
                            "voter_bt_scan_state",
                            JSONObject().put("scanning", true)
                        )
                    }

                    BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> {
                        dispatchJsCustomEvent(
                            "voter_bt_scan_state",
                            JSONObject().put("scanning", false)
                        )
                    }

                    BluetoothDevice.ACTION_FOUND -> {
                        val dev = extractBluetoothDeviceFromIntent(intent) ?: return
                        val addr = dev.address ?: return
                        if (addr.isBlank()) return
                        val devName = try {
                            dev.name?.trim()?.takeIf { it.isNotEmpty() } ?: "Bluetooth Device ($addr)"
                        } catch (_: Exception) {
                            "Bluetooth Device ($addr)"
                        }
                        val bonded = try {
                            dev.bondState == BluetoothDevice.BOND_BONDED
                        } catch (_: Exception) {
                            false
                        }
                        val payload = JSONObject()
                            .put("name", devName)
                            .put("address", addr)
                            .put("bonded", bonded)
                            .put("isLikelyPrinter", isLikelyThermalPrinterName(devName))
                        dispatchJsCustomEvent("voter_bt_device_found", payload)
                    }

                    BluetoothDevice.ACTION_BOND_STATE_CHANGED -> {
                        val dev = extractBluetoothDeviceFromIntent(intent) ?: return
                        val addr = dev.address ?: ""
                        val bondState = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE)
                        val prevBondState = intent.getIntExtra(BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE, BluetoothDevice.BOND_NONE)
                        val devName = try {
                            dev.name ?: "Bluetooth Printer"
                        } catch (_: Exception) {
                            "Bluetooth Printer"
                        }

                        dispatchJsCustomEvent(
                            "voter_bt_bond_state",
                            JSONObject()
                                .put("address", addr)
                                .put("name", devName)
                                .put("bondState", bondState)
                        )

                        val waitingAddr = pendingBondAddress
                        val waitingReqId = pendingBondRequestId
                        if (waitingAddr != null && waitingReqId != null && waitingAddr.equals(addr, ignoreCase = true)) {
                            if (bondState == BluetoothDevice.BOND_BONDED) {
                                pendingBondAddress = null
                                pendingBondRequestId = null
                                btExecutor.execute {
                                    val resJson = connectBluetoothPrinterByAddress(addr)
                                    dispatchBtAsyncResult(waitingReqId, resJson)
                                }
                            } else if (bondState == BluetoothDevice.BOND_NONE && prevBondState == BluetoothDevice.BOND_BONDING) {
                                pendingBondAddress = null
                                pendingBondRequestId = null
                                val fail = JSONObject()
                                    .put("success", false)
                                    .put("errorCode", "CONNECT_FAILED")
                                    .put("error", "প্রিন্টার পেয়ার (Pair) সম্পন্ন হয়নি। পিন চাইলে 0000 অথবা 1234 দিন।")
                                    .toString()
                                dispatchBtAsyncResult(waitingReqId, fail)
                            }
                        }
                    }

                    BluetoothDevice.ACTION_ACL_DISCONNECTED -> {
                        val dev = extractBluetoothDeviceFromIntent(intent) ?: return
                        val addr = dev.address ?: ""
                        var wasActive = false
                        synchronized(btLock) {
                            if (activeBtDevice?.address?.equals(addr, ignoreCase = true) == true) {
                                wasActive = true
                                try {
                                    activeBtSocket?.close()
                                } catch (ignored: Exception) {}
                                activeBtSocket = null
                                activeBtDevice = null
                            }
                        }
                        if (wasActive) {
                            dispatchJsCustomEvent(
                                "voter_bt_connection_changed",
                                JSONObject()
                                    .put("connected", false)
                                    .put("address", addr)
                            )
                        }
                    }
                }
            } catch (e: Exception) {
                Log.w("VoterApp", "bluetoothEventReceiver error", e)
            }
        }
    }

    private fun extractBluetoothDeviceFromIntent(intent: Intent): BluetoothDevice? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
        }
    }

    private fun dispatchJsSimpleEvent(eventName: String) {
        try {
            if (::webView.isInitialized) {
                webView.post {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('$eventName'));",
                        null
                    )
                }
            }
        } catch (ignored: Exception) {}
    }

    private fun dispatchJsCustomEvent(eventName: String, detailObj: JSONObject) {
        try {
            if (::webView.isInitialized) {
                val quoted = JSONObject.quote(detailObj.toString())
                webView.post {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('$eventName', { detail: JSON.parse($quoted) }));",
                        null
                    )
                }
            }
        } catch (ignored: Exception) {}
    }

    private fun dispatchBtAsyncResult(requestId: String, rawJsonResult: String) {
        try {
            val parsed = try {
                JSONObject(rawJsonResult)
            } catch (_: Exception) {
                JSONObject().put("success", false).put("error", rawJsonResult)
            }
            val wrapper = JSONObject()
                .put("requestId", requestId)
                .put("result", parsed)
            dispatchJsCustomEvent("voter_bt_async_result", wrapper)
        } catch (e: Exception) {
            Log.e("VoterApp", "dispatchBtAsyncResult error", e)
        }
    }

    // Auto-resume APK installation immediately after user enables "Allow from this source"
    private val installPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        notifyWebInstallPermissionChanged()
        val waiting = awaitingInstallPermissionFile
        if (waiting != null && waiting.exists() && canInstallUnknownApps()) {
            awaitingInstallPermissionFile = null
            Handler(Looper.getMainLooper()).postDelayed({
                installDownloadedApk(waiting)
            }, 200)
        }
    }

    // File Chooser Launcher for uploads
    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            val dataIntent = result.data
            val singleUri = dataIntent?.data
            val clipData = dataIntent?.clipData
            val results: Array<Uri>? = when {
                singleUri != null -> arrayOf(singleUri)
                clipData != null -> {
                    val count = clipData.itemCount
                    Array(count) { i -> clipData.getItemAt(i).uri }
                }
                else -> null
            }
            fileChooserCallback?.onReceiveValue(results)
        } else {
            fileChooserCallback?.onReceiveValue(null)
        }
        fileChooserCallback = null
    }

    // Request RECORD_AUDIO permission for smooth in-app streaming Bengali Voice Search
    private val voiceAudioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            startInAppSpeechRecognizer(pendingVoiceLang)
        } else {
            // Even without in-app mic permission, Google's system voice dialog still works!
            launchSystemVoiceIntent(pendingVoiceLang)
        }
    }

    // Native Android Voice Search Launcher (System RecognizerIntent fallback returning top 5 alternatives)
    private val voiceRecognitionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        try {
            if (result.resultCode == RESULT_OK) {
                val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                if (!matches.isNullOrEmpty()) {
                    dispatchVoiceResult(matches)
                    return@registerForActivityResult
                }
            } else if (result.resultCode == RESULT_CANCELED) {
                dispatchVoiceError("ভয়েস সার্চ বাতিল করা হয়েছে", cancelled = true)
                return@registerForActivityResult
            }
            dispatchVoiceError("কোনো কথা শোনা যায়নি, আবার চেষ্টা করুন", cancelled = false)
        } catch (e: Exception) {
            Log.e("VoterApp", "voiceRecognitionLauncher error", e)
            dispatchVoiceError("ভয়েস সার্চ চালু করতে সমস্যা হয়েছে", cancelled = false)
        }
    }

    private fun dispatchVoiceResult(matches: List<String>?) {
        val cleaned = mutableListOf<String>()
        if (matches != null) {
            for (raw in matches) {
                val t = raw.trim()
                if (t.isNotEmpty() && !cleaned.contains(t)) {
                    cleaned.add(t)
                    if (cleaned.size >= 5) break
                }
            }
        }
        if (cleaned.isEmpty()) {
            dispatchVoiceError("কোনো কথা শোনা যায়নি, মাইকের কাছে স্পষ্ট করে বলুন", cancelled = false)
            return
        }
        val altArr = JSONArray()
        for (item in cleaned) {
            altArr.put(item)
        }
        val payload = JSONObject()
            .put("text", cleaned[0])
            .put("alternatives", altArr)
        dispatchJsCustomEvent("voter_native_voice_result", payload)
    }

    private fun dispatchVoiceError(message: String, cancelled: Boolean = false) {
        val errPayload = JSONObject()
            .put("message", message)
            .put("cancelled", cancelled)
        dispatchJsCustomEvent("voter_native_voice_error", errPayload)
    }

    private fun launchSystemVoiceIntent(lang: String) {
        try {
            val resolvedLang = if (lang.isNotBlank()) lang else "bn-BD"
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLang)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, resolvedLang)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                putExtra(RecognizerIntent.EXTRA_PROMPT, "ভোটারের নাম, পিতা বা ক্রমিক বলুন...")
            }
            voiceRecognitionLauncher.launch(intent)
        } catch (e: Exception) {
            Log.e("VoterApp", "launchSystemVoiceIntent error", e)
            dispatchVoiceError("এই ফোনে গুগল ভয়েস সার্চ পাওয়া যায়নি", cancelled = false)
        }
    }

    private fun startInAppSpeechRecognizer(lang: String) {
        val resolvedLang = if (lang.isNotBlank()) lang else "bn-BD"
        try {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                launchSystemVoiceIntent(resolvedLang)
                return
            }

            try {
                speechRecognizer?.cancel()
                speechRecognizer?.destroy()
            } catch (ignored: Exception) {}
            speechRecognizer = null

            val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer = recognizer
            isSpeechRecognizerListening = true
            lastVoiceRmsEmitMs = 0L

            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    dispatchJsSimpleEvent("voter_native_voice_ready")
                }

                override fun onBeginningOfSpeech() {}

                override fun onRmsChanged(rmsdB: Float) {
                    val now = System.currentTimeMillis()
                    if (now - lastVoiceRmsEmitMs < 65L) return
                    lastVoiceRmsEmitMs = now
                    val normalized = ((rmsdB + 2.0f) / 12.0f).coerceIn(0.0f, 1.0f)
                    dispatchJsCustomEvent(
                        "voter_native_voice_rms",
                        JSONObject().put("level", normalized.toDouble())
                    )
                }

                override fun onBufferReceived(buffer: ByteArray?) {}

                override fun onEndOfSpeech() {
                    dispatchJsSimpleEvent("voter_native_voice_processing")
                }

                override fun onError(error: Int) {
                    isSpeechRecognizerListening = false
                    when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH,
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                            dispatchVoiceError(
                                "কোনো কথা শোনা যায়নি — মাইকের কাছে স্পষ্ট করে আবার বলুন",
                                cancelled = false
                            )
                        }
                        SpeechRecognizer.ERROR_NETWORK,
                        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> {
                            dispatchVoiceError(
                                "ভয়েস সার্চের জন্য ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন",
                                cancelled = false
                            )
                        }
                        SpeechRecognizer.ERROR_AUDIO -> {
                            dispatchVoiceError(
                                "মাইক্রোফোন চালু করা যায়নি, আবার চেষ্টা করুন",
                                cancelled = false
                            )
                        }
                        else -> {
                            // Gracefully fall back to Google's system voice recognizer dialog on OEM quirks
                            Log.w("VoterApp", "In-app SpeechRecognizer error=$error, falling back to RecognizerIntent")
                            launchSystemVoiceIntent(resolvedLang)
                        }
                    }
                }

                override fun onResults(results: Bundle?) {
                    isSpeechRecognizerListening = false
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    dispatchVoiceResult(matches)
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        ?: ""
                    if (partial.isNotEmpty()) {
                        dispatchJsCustomEvent(
                            "voter_native_voice_partial",
                            JSONObject().put("text", partial)
                        )
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLang)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, resolvedLang)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            }
            recognizer.startListening(intent)
        } catch (e: Exception) {
            isSpeechRecognizerListening = false
            Log.w("VoterApp", "startInAppSpeechRecognizer failed, falling back to intent", e)
            launchSystemVoiceIntent(resolvedLang)
        }
    }

    private fun startEnhancedVoiceSearch(lang: String) {
        pendingVoiceLang = if (lang.isNotBlank()) lang else "bn-BD"
        if (SpeechRecognizer.isRecognitionAvailable(this)) {
            val hasAudio = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (hasAudio) {
                startInAppSpeechRecognizer(pendingVoiceLang)
            } else {
                voiceAudioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        } else {
            launchSystemVoiceIntent(pendingVoiceLang)
        }
    }

    private fun stopInAppSpeechRecognizer() {
        try {
            if (isSpeechRecognizerListening) {
                speechRecognizer?.stopListening()
            }
        } catch (ignored: Exception) {}
    }

    private fun cancelInAppSpeechRecognizer() {
        isSpeechRecognizerListening = false
        try {
            speechRecognizer?.cancel()
        } catch (ignored: Exception) {}
    }

    // Bluetooth, Location & Notification Permissions Launcher
    private val runtimePermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val allGranted = permissions.entries.all { it.value }
        if (allGranted) {
            Log.d("VoterApp", "Runtime permissions granted.")
        } else {
            Log.w("VoterApp", "Some runtime permissions were denied.")
        }
        dispatchJsSimpleEvent("voter_bt_permissions_updated")
    }

    @SuppressLint("SetJavaScriptEnabled", "UnspecifiedRegisterReceiverFlag")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        swipeRefreshLayout = findViewById(R.id.swipeRefreshLayout)
        errorView = findViewById(R.id.errorView)
        btnRetry = findViewById(R.id.btnRetry)

        // Initialize Android Jetpack WebViewAssetLoader for secure HTTPS local asset loading
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        registerBluetoothEventsReceiver()
        requestRuntimePermissions()
        setupWebView()
        setupSwipeRefresh()
        setupBackNavigation()

        btnRetry.setOnClickListener {
            errorView.visibility = View.GONE
            loadTargetUrl()
        }

        loadTargetUrl()
    }

    private fun registerBluetoothEventsReceiver() {
        if (isBtReceiverRegistered) return
        try {
            val filter = IntentFilter().apply {
                addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
                addAction(BluetoothAdapter.ACTION_DISCOVERY_STARTED)
                addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
                addAction(BluetoothDevice.ACTION_FOUND)
                addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
                addAction(BluetoothDevice.ACTION_ACL_CONNECTED)
                addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
            }
            ContextCompat.registerReceiver(
                this,
                bluetoothEventReceiver,
                filter,
                ContextCompat.RECEIVER_EXPORTED
            )
            isBtReceiverRegistered = true
        } catch (e: Exception) {
            Log.w("VoterApp", "registerBluetoothEventsReceiver failed", e)
        }
    }

    override fun onStart() {
        super.onStart()
        dispatchJsSimpleEvent("voter_app_foreground")
    }

    override fun onStop() {
        dispatchJsSimpleEvent("voter_app_background")
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        notifyWebInstallPermissionChanged()
        val waiting = awaitingInstallPermissionFile
        if (waiting != null && waiting.exists() && canInstallUnknownApps()) {
            awaitingInstallPermissionFile = null
            Handler(Looper.getMainLooper()).postDelayed({
                installDownloadedApk(waiting)
            }, 250)
        }
    }

    private fun notifyWebInstallPermissionChanged() {
        try {
            if (::webView.isInitialized) {
                val allowed = canInstallUnknownApps()
                webView.post {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('voter_install_permission_changed', { detail: { allowed: $allowed } }));",
                        null
                    )
                }
            }
        } catch (ignored: Exception) {}
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.hasExtra("update_apk_url")) {
            Handler(Looper.getMainLooper()).postDelayed({
                webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('voter_open_update_modal'));",
                    null
                )
            }, 350)
        }
    }

    private fun requestRuntimePermissions() {
        val permissionsToRequest = mutableListOf<String>()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.BLUETOOTH_SCAN)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.ACCESS_FINE_LOCATION)
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        if (permissionsToRequest.isNotEmpty()) {
            runtimePermissionsLauncher.launch(permissionsToRequest.toTypedArray())
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings: WebSettings = webView.settings

        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true

        @Suppress("DEPRECATION")
        settings.allowFileAccessFromFileURLs = true
        @Suppress("DEPRECATION")
        settings.allowUniversalAccessFromFileURLs = true

        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.textZoom = 100
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        webView.overScrollMode = View.OVER_SCROLL_NEVER

        val originalUa = settings.userAgentString ?: ""
        settings.userAgentString = "$originalUa VoterAppAndroid/${getInstalledVersionName()}"

        // Expose Native JavaScript Interface
        webView.addJavascriptInterface(WebAppInterface(this), "AndroidNative")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress < 100) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                Log.d("VoterAppJS", "${consoleMessage?.message()} -- Line ${consoleMessage?.lineNumber()}")
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request != null) {
                    request.grant(request.resources)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback

                val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }
                if (fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }

                try {
                    filePickerLauncher.launch(intent)
                } catch (e: Exception) {
                    fileChooserCallback = null
                    return false
                }
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false

                if (url.startsWith("tel:") || url.startsWith("mailto:") || url.startsWith("sms:") || url.startsWith("whatsapp:")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        return true
                    } catch (e: Exception) {
                        Log.e("VoterApp", "Error opening scheme: $url", e)
                    }
                }

                if (url.endsWith(".apk") || url.contains("/releases/download/") || url.contains("/releases/latest/download/")) {
                    downloadApkAndPromptInstall(url, "latest")
                    return true
                }

                if (url.contains("wa.me") || url.contains("api.whatsapp.com") || url.contains("console.firebase.google.com") || url.contains("accounts.google.com")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        return true
                    } catch (e: Exception) {
                        Log.e("VoterApp", "Error opening browser: $url", e)
                    }
                }

                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                errorView.visibility = View.GONE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                progressBar.visibility = View.GONE
                swipeRefreshLayout.isRefreshing = false
                errorView.visibility = View.GONE
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    progressBar.visibility = View.GONE
                    swipeRefreshLayout.isRefreshing = false
                    val failedUrl = request.url?.toString() ?: ""
                    if (failedUrl.contains("appassets.androidplatform.net")) {
                        view?.loadUrl(defaultLiveUrl)
                    } else {
                        errorView.visibility = View.VISIBLE
                    }
                }
            }
        }
    }

    private fun checkLocalAssetExists(): Boolean {
        return try {
            assets.open("public/index.html").close()
            true
        } catch (e: Exception) {
            false
        }
    }

    private fun loadTargetUrl() {
        if (checkLocalAssetExists()) {
            webView.loadUrl(localAppUrl)
        } else {
            webView.loadUrl(defaultLiveUrl)
        }
    }

    private fun setupSwipeRefresh() {
        // Pull-down-to-refresh disabled so swiping down while scrolling never reloads the app
        swipeRefreshLayout.isEnabled = false
        swipeRefreshLayout.isRefreshing = false
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return typeof window.__HANDLE_ANDROID_BACK__ === 'function' ? Boolean(window.__HANDLE_ANDROID_BACK__()) : false; })();"
                ) { result ->
                    if (result == "true") {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        if (doubleBackToExitPressedOnce) {
                            finish()
                        } else {
                            doubleBackToExitPressedOnce = true
                            Toast.makeText(
                                this@MainActivity,
                                getString(R.string.exit_prompt),
                                Toast.LENGTH_SHORT
                            ).show()

                            Handler(Looper.getMainLooper()).postDelayed({
                                doubleBackToExitPressedOnce = false
                            }, 2000)
                        }
                    }
                }
            }
        })
    }

    fun getInstalledVersionCode(): Long {
        return try {
            val pInfo = packageManager.getPackageInfo(packageName, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pInfo.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                pInfo.versionCode.toLong()
            }
        } catch (e: Exception) {
            100L
        }
    }

    fun getInstalledVersionName(): String {
        return try {
            val pInfo = packageManager.getPackageInfo(packageName, 0)
            pInfo.versionName ?: "1.0.0"
        } catch (e: Exception) {
            "1.0.0"
        }
    }

    /**
     * Native HTML Printing via Android PrintManager
     */
    @SuppressLint("SetJavaScriptEnabled")
    fun executeNativePrintHtml(htmlContent: String, jobTitle: String) {
        runOnUiThread {
            try {
                val pWebView = WebView(this@MainActivity)
                pWebView.settings.javaScriptEnabled = true
                pWebView.settings.allowFileAccess = true
                pWebView.settings.domStorageEnabled = true

                pWebView.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): WebResourceResponse? {
                        val url = request?.url ?: return null
                        return assetLoader.shouldInterceptRequest(url)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        Handler(Looper.getMainLooper()).postDelayed({
                            try {
                                val printManager = getSystemService(Context.PRINT_SERVICE) as? PrintManager
                                val adapter = pWebView.createPrintDocumentAdapter(jobTitle)
                                val attributes = PrintAttributes.Builder()
                                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                    .build()
                                printManager?.print(jobTitle, adapter, attributes)
                            } catch (e: Exception) {
                                Log.e("VoterApp", "PrintManager error", e)
                                Toast.makeText(this@MainActivity, "প্রিন্ট সার্ভিস চালু করা যায়নি", Toast.LENGTH_SHORT).show()
                            }
                        }, 350)
                    }
                }

                printWebView = pWebView
                pWebView.loadDataWithBaseURL(
                    "https://appassets.androidplatform.net/assets/public/",
                    htmlContent,
                    "text/html",
                    "UTF-8",
                    null
                )
            } catch (e: Exception) {
                Log.e("VoterApp", "executeNativePrintHtml failed", e)
            }
        }
    }

    /**
     * Resolve BluetoothAdapter safely across Android versions (API 23..35+)
     */
    private fun getBluetoothAdapter(): BluetoothAdapter? {
        return try {
            val manager = getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            @Suppress("DEPRECATION")
            manager?.adapter ?: BluetoothAdapter.getDefaultAdapter()
        } catch (e: Exception) {
            Log.w("VoterApp", "getBluetoothAdapter error", e)
            null
        }
    }

    private fun hasBluetoothConnectPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun hasBluetoothScanPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.BLUETOOTH_SCAN
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun isLikelyThermalPrinterName(rawName: String): Boolean {
        val devName = rawName.lowercase()
        val printerKeywords = listOf(
            "mtp", "pt-", "rpp", "pos", "printer", "thermal", "xp-", "zj-",
            "bt-", "innerprinter", "bluetooth", "58", "80", "goojprt", "hoin",
            "nyear", "peripage", "phomemo", "bixolon", "sewoo", "sprt", "sunmi",
            "gp-", "p58", "c58", "m58", "k58", "mht", "hprt", "gprinter",
            "rongta", "print", "mini", "mpt", "rp58", "rp80", "mp58", "mp80"
        )
        for (kw in printerKeywords) {
            if (devName.contains(kw)) return true
        }
        return false
    }

    @SuppressLint("MissingPermission")
    private fun buildDevicesJsonArray(bondedList: List<BluetoothDevice>): JSONArray {
        val sorted = bondedList.sortedWith(
            compareByDescending<BluetoothDevice> { isLikelyThermalPrinterName(it.name ?: "") }
                .thenBy { (it.name ?: "").lowercase() }
        )
        val arr = JSONArray()
        for (dev in sorted) {
            val item = JSONObject()
            val devName = dev.name ?: "Bluetooth Device"
            item.put("name", devName)
            item.put("address", dev.address ?: "")
            item.put("isLikelyPrinter", isLikelyThermalPrinterName(devName))
            arr.put(item)
        }
        return arr
    }

    /**
     * Commercial-grade fast RFCOMM SPP connection:
     * - Cancels active discovery and lets radio settle briefly so RFCOMM handshake never collides with Inquiry scan
     * - Remembers the last successful socket mode per printer MAC address in SharedPreferences
     * - Tries Insecure RFCOMM first by default (connects in <400ms on 95% of 58mm/80mm portable thermal printers),
     *   then Secure RFCOMM, then Insecure Channel-1 reflection, then Secure Channel-1 reflection.
     */
    @SuppressLint("MissingPermission")
    private fun connectRfcommSocket(device: BluetoothDevice, adapter: BluetoothAdapter): BluetoothSocket {
        try {
            if (adapter.isDiscovering) {
                adapter.cancelDiscovery()
                Thread.sleep(90)
            } else {
                adapter.cancelDiscovery()
            }
        } catch (ignored: Exception) {}

        val prefs = getSharedPreferences("voter_bt_prefs", Context.MODE_PRIVATE)
        val prefKey = "rfcomm_mode_${(device.address ?: "").uppercase()}"
        val rememberedMode = prefs.getString(prefKey, null)

        val defaultOrder = listOf("insecure", "secure", "insecure_ch1", "channel1")
        val attemptOrder = if (rememberedMode != null && defaultOrder.contains(rememberedMode)) {
            listOf(rememberedMode) + defaultOrder.filter { it != rememberedMode }
        } else {
            defaultOrder
        }

        var lastError: Exception? = null

        for ((idx, mode) in attemptOrder.withIndex()) {
            var candidateSock: BluetoothSocket? = null
            try {
                val openedSock: BluetoothSocket = when (mode) {
                    "insecure" -> device.createInsecureRfcommSocketToServiceRecord(sppUuid)
                    "secure" -> device.createRfcommSocketToServiceRecord(sppUuid)
                    "insecure_ch1" -> {
                        val m = device.javaClass.getMethod(
                            "createInsecureRfcommSocket",
                            Int::class.javaPrimitiveType
                        )
                        m.invoke(device, 1) as BluetoothSocket
                    }
                    else -> {
                        val m = device.javaClass.getMethod(
                            "createRfcommSocket",
                            Int::class.javaPrimitiveType
                        )
                        m.invoke(device, 1) as BluetoothSocket
                    }
                } ?: throw RuntimeException("BluetoothSocket returned null for mode '$mode'")
                candidateSock = openedSock
                openedSock.connect()
                prefs.edit().putString(prefKey, mode).apply()
                return openedSock
            } catch (e: Exception) {
                lastError = e
                try {
                    candidateSock?.close()
                } catch (ignored: Exception) {}
                Log.w("VoterApp", "RFCOMM mode '$mode' failed for ${device.address}: ${e.message}")
                if (idx < attemptOrder.size - 1) {
                    try {
                        Thread.sleep(160)
                    } catch (ignored: Exception) {}
                }
            }
        }

        throw lastError ?: RuntimeException("Unable to open Bluetooth RFCOMM socket")
    }

    @SuppressLint("MissingPermission")
    fun getConnectedPrinterStatusJson(): String {
        val json = JSONObject()
        val permOk = hasBluetoothConnectPermission()
        val adapter = getBluetoothAdapter()
        val btOn = adapter?.isEnabled == true
        json.put("permissionGranted", permOk)
        json.put("bluetoothEnabled", btOn)

        synchronized(btLock) {
            val sock = activeBtSocket
            val dev = activeBtDevice
            val isConn = btOn && sock != null && sock.isConnected && dev != null
            json.put("connected", isConn)
            if (isConn && dev != null) {
                json.put("name", try { dev.name ?: "Bluetooth Printer" } catch (_: Exception) { "Bluetooth Printer" })
                json.put("address", dev.address ?: "")
            } else {
                json.put("name", "")
                json.put("address", "")
            }
        }
        return json.toString()
    }

    @SuppressLint("MissingPermission")
    fun promptEnableBluetoothInApp() {
        runOnUiThread {
            try {
                if (!hasBluetoothConnectPermission()) {
                    requestRuntimePermissions()
                    return@runOnUiThread
                }
                val adapter = getBluetoothAdapter()
                if (adapter != null && !adapter.isEnabled) {
                    val enableIntent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)
                    enableBluetoothLauncher.launch(enableIntent)
                } else {
                    dispatchJsCustomEvent(
                        "voter_bt_state_changed",
                        JSONObject().put("enabled", adapter?.isEnabled == true)
                    )
                }
            } catch (e: Exception) {
                Log.w("VoterApp", "promptEnableBluetoothInApp fallback to settings", e)
                openBluetoothSettingsScreen()
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun startNearbyBluetoothScanJson(): String {
        val json = JSONObject()
        try {
            if (!hasBluetoothConnectPermission() || !hasBluetoothScanPermission()) {
                runOnUiThread { requestRuntimePermissions() }
                json.put("success", false)
                json.put("errorCode", "PERMISSION_DENIED")
                json.put("error", "আশেপাশের প্রিন্টার স্ক্যান করতে ব্লুটুথ ও লোকেশন/Nearby Devices অনুমতি দিন।")
                return json.toString()
            }
            val adapter = getBluetoothAdapter()
            if (adapter == null) {
                json.put("success", false)
                json.put("errorCode", "NO_ADAPTER")
                json.put("error", "ফোনে ব্লুটুথ পাওয়া যায়নি।")
                return json.toString()
            }
            if (!adapter.isEnabled) {
                json.put("success", false)
                json.put("errorCode", "BLUETOOTH_DISABLED")
                json.put("error", "ফোনের ব্লুটুথ বন্ধ আছে। আগে ব্লুটুথ চালু করুন।")
                return json.toString()
            }

            if (adapter.isDiscovering) {
                adapter.cancelDiscovery()
            }
            val started = adapter.startDiscovery()
            json.put("success", started)
            if (!started) {
                json.put("errorCode", "UNKNOWN_ERROR")
                json.put("error", "স্ক্যান শুরু করা যায়নি। ফোনের লোকেশন (Location) চালু আছে কিনা দেখুন।")
            }
            return json.toString()
        } catch (e: Exception) {
            Log.e("VoterApp", "startNearbyBluetoothScanJson error", e)
            json.put("success", false)
            json.put("errorCode", "UNKNOWN_ERROR")
            json.put("error", "স্ক্যান করতে সমস্যা হয়েছে: ${e.message ?: ""}")
            return json.toString()
        }
    }

    @SuppressLint("MissingPermission")
    fun stopNearbyBluetoothScan() {
        try {
            val adapter = getBluetoothAdapter()
            if (adapter != null && hasBluetoothScanPermission() && adapter.isDiscovering) {
                adapter.cancelDiscovery()
            }
        } catch (ignored: Exception) {}
    }

    @SuppressLint("MissingPermission")
    fun pairAndConnectBluetoothPrinterAsync(requestId: String, targetAddress: String) {
        btExecutor.execute {
            try {
                if (!hasBluetoothConnectPermission()) {
                    val err = JSONObject()
                        .put("success", false)
                        .put("errorCode", "PERMISSION_DENIED")
                        .put("error", "ব্লুটুথ অনুমতি দেওয়া নেই।")
                        .toString()
                    dispatchBtAsyncResult(requestId, err)
                    return@execute
                }
                val adapter = getBluetoothAdapter()
                if (adapter == null || !adapter.isEnabled) {
                    val err = JSONObject()
                        .put("success", false)
                        .put("errorCode", "BLUETOOTH_DISABLED")
                        .put("error", "ফোনের ব্লুটুথ বন্ধ আছে।")
                        .toString()
                    dispatchBtAsyncResult(requestId, err)
                    return@execute
                }

                try {
                    if (adapter.isDiscovering) {
                        adapter.cancelDiscovery()
                        Thread.sleep(80)
                    }
                } catch (ignored: Exception) {}

                val device = adapter.getRemoteDevice(targetAddress.trim().uppercase())
                if (device.bondState == BluetoothDevice.BOND_BONDED) {
                    val res = connectBluetoothPrinterByAddress(targetAddress)
                    dispatchBtAsyncResult(requestId, res)
                    return@execute
                }

                pendingBondAddress = device.address
                pendingBondRequestId = requestId
                val initiated = device.createBond()
                if (!initiated) {
                    // Fallback: attempt direct insecure RFCOMM connection (many POS printers auto-bond on connect!)
                    pendingBondAddress = null
                    pendingBondRequestId = null
                    val res = connectBluetoothPrinterByAddress(targetAddress)
                    dispatchBtAsyncResult(requestId, res)
                }
            } catch (e: Exception) {
                pendingBondAddress = null
                pendingBondRequestId = null
                val err = JSONObject()
                    .put("success", false)
                    .put("errorCode", "CONNECT_FAILED")
                    .put("error", "প্রিন্টারে পেয়ার বা কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।")
                    .toString()
                dispatchBtAsyncResult(requestId, err)
            }
        }
    }

    /**
     * Open Android System Bluetooth Settings so user can turn on BT or pair a printer
     */
    fun openBluetoothSettingsScreen() {
        try {
            val intent = Intent(Settings.ACTION_BLUETOOTH_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (e: Exception) {
            Log.e("VoterApp", "Failed to open Bluetooth settings", e)
            Toast.makeText(this, "ফোনের Settings > Bluetooth চালু করুন", Toast.LENGTH_LONG).show()
        }
    }

    /**
     * List all paired Bluetooth devices with detailed status & errorCode for JS UI
     */
    @SuppressLint("MissingPermission")
    fun getPairedBluetoothDevicesJson(): String {
        val json = JSONObject()
        try {
            if (!hasBluetoothConnectPermission()) {
                json.put("success", false)
                json.put("errorCode", "PERMISSION_DENIED")
                json.put("bluetoothEnabled", false)
                json.put("permissionGranted", false)
                json.put("error", "ব্লুটুথ অনুমতি (Nearby Devices) দেওয়া নেই। নিচের বাটনে চাপ দিয়ে অনুমতি দিন।")
                json.put("devices", JSONArray())
                return json.toString()
            }

            val adapter = getBluetoothAdapter()
            if (adapter == null) {
                json.put("success", false)
                json.put("errorCode", "NO_ADAPTER")
                json.put("bluetoothEnabled", false)
                json.put("permissionGranted", true)
                json.put("error", "এই ফোনে ব্লুটুথ হার্ডওয়্যার পাওয়া যায়নি।")
                json.put("devices", JSONArray())
                return json.toString()
            }

            if (!adapter.isEnabled) {
                json.put("success", false)
                json.put("errorCode", "BLUETOOTH_DISABLED")
                json.put("bluetoothEnabled", false)
                json.put("permissionGranted", true)
                json.put("error", "ফোনের ব্লুটুথ বন্ধ আছে। এক ক্লিকে ব্লুটুথ চালু করুন।")
                json.put("devices", JSONArray())
                return json.toString()
            }

            val bondedList: List<BluetoothDevice> = adapter.bondedDevices?.toList() ?: emptyList()
            if (bondedList.isEmpty()) {
                json.put("success", false)
                json.put("errorCode", "NO_PAIRED_DEVICES")
                json.put("bluetoothEnabled", true)
                json.put("permissionGranted", true)
                json.put("error", "কোনো পেয়ার করা প্রিন্টার নেই। নিচ থেকে 'নতুন প্রিন্টার স্ক্যান করুন' চাপুন।")
                json.put("devices", JSONArray())
                return json.toString()
            }

            json.put("success", true)
            json.put("errorCode", "")
            json.put("bluetoothEnabled", true)
            json.put("permissionGranted", true)
            json.put("devices", buildDevicesJsonArray(bondedList))
            return json.toString()
        } catch (e: Exception) {
            Log.e("VoterApp", "getPairedBluetoothDevicesJson error", e)
            json.put("success", false)
            json.put("errorCode", "UNKNOWN_ERROR")
            json.put("bluetoothEnabled", false)
            json.put("permissionGranted", hasBluetoothConnectPermission())
            json.put("error", "ব্লুটুথ তালিকা লোড করা যায়নি: ${e.message ?: "অজানা ত্রুটি"}")
            json.put("devices", JSONArray())
            return json.toString()
        }
    }

    /**
     * Connect directly to a specific Bluetooth printer by MAC address
     */
    @SuppressLint("MissingPermission")
    fun connectBluetoothPrinterByAddress(targetAddress: String): String {
        val json = JSONObject()
        synchronized(btLock) {
            try {
                if (!hasBluetoothConnectPermission()) {
                    json.put("success", false)
                    json.put("errorCode", "PERMISSION_DENIED")
                    json.put("error", "ব্লুটুথ অনুমতি (Nearby Devices) দেওয়া নেই।")
                    return json.toString()
                }

                val adapter = getBluetoothAdapter()
                if (adapter == null) {
                    json.put("success", false)
                    json.put("errorCode", "NO_ADAPTER")
                    json.put("error", "এই ফোনে ব্লুটুথ সাপোর্ট পাওয়া যায়নি।")
                    return json.toString()
                }

                if (!adapter.isEnabled) {
                    json.put("success", false)
                    json.put("errorCode", "BLUETOOTH_DISABLED")
                    json.put("error", "ফোনের ব্লুটুথ বন্ধ আছে। আগে ব্লুটুথ চালু (ON) করুন।")
                    return json.toString()
                }

                val cleanAddr = targetAddress.trim()
                val bondedList: List<BluetoothDevice> = adapter.bondedDevices?.toList() ?: emptyList()
                var targetDevice: BluetoothDevice? = null
                for (dev in bondedList) {
                    if (dev.address.equals(cleanAddr, ignoreCase = true)) {
                        targetDevice = dev
                        break
                    }
                }
                if (targetDevice == null && cleanAddr.isNotBlank()) {
                    try {
                        targetDevice = adapter.getRemoteDevice(cleanAddr.uppercase())
                    } catch (ignored: Exception) {}
                }

                if (targetDevice == null) {
                    json.put("success", false)
                    json.put("errorCode", "DEVICE_NOT_FOUND")
                    json.put("error", "নির্বাচিত ব্লুটুথ প্রিন্টারটি পাওয়া যায়নি।")
                    return json.toString()
                }

                val existingSocket = activeBtSocket
                val existingDevice = activeBtDevice
                if (existingSocket == null || !existingSocket.isConnected || !existingDevice?.address.equals(targetDevice.address, ignoreCase = true)) {
                    try {
                        existingSocket?.close()
                    } catch (ignored: Exception) {}
                    activeBtSocket = null

                    val newSock = connectRfcommSocket(targetDevice, adapter)
                    activeBtSocket = newSock
                    activeBtDevice = targetDevice
                }

                val resolvedName = targetDevice.name ?: "Bluetooth Printer"
                val resolvedAddress = targetDevice.address ?: cleanAddr
                json.put("success", true)
                json.put("name", resolvedName)
                json.put("address", resolvedAddress)

                dispatchJsCustomEvent(
                    "voter_bt_connection_changed",
                    JSONObject()
                        .put("connected", true)
                        .put("name", resolvedName)
                        .put("address", resolvedAddress)
                )
                return json.toString()
            } catch (e: Exception) {
                Log.e("VoterApp", "connectBluetoothPrinterByAddress error", e)
                try {
                    activeBtSocket?.close()
                } catch (ignored: Exception) {}
                activeBtSocket = null
                activeBtDevice = null
                dispatchJsCustomEvent(
                    "voter_bt_connection_changed",
                    JSONObject().put("connected", false)
                )
                json.put("success", false)
                json.put("errorCode", "CONNECT_FAILED")
                json.put("error", "প্রিন্টারে কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে ও ফোনের কাছাকাছি আছে কিনা দেখুন।")
                return json.toString()
            }
        }
    }

    /**
     * Auto-detect Paired Bluetooth Thermal Printer from Phone Settings
     */
    @SuppressLint("MissingPermission")
    fun findPairedThermalPrinter(autoConnectSocket: Boolean): String {
        val json = JSONObject()
        try {
            if (!hasBluetoothConnectPermission()) {
                json.put("success", false)
                json.put("errorCode", "PERMISSION_DENIED")
                json.put("error", "ব্লুটুথ অনুমতি (Nearby Devices) দেওয়া নেই।")
                return json.toString()
            }

            val adapter = getBluetoothAdapter()
            if (adapter == null) {
                json.put("success", false)
                json.put("errorCode", "NO_ADAPTER")
                json.put("error", "এই ফোনে ব্লুটুথ পাওয়া যায়নি।")
                return json.toString()
            }
            if (!adapter.isEnabled) {
                json.put("success", false)
                json.put("errorCode", "BLUETOOTH_DISABLED")
                json.put("error", "ফোনের ব্লুটুথ বন্ধ আছে। আগে ব্লুটুথ চালু (ON) করুন।")
                return json.toString()
            }

            val bondedList: List<BluetoothDevice> = adapter.bondedDevices?.toList() ?: emptyList()
            if (bondedList.isEmpty()) {
                json.put("success", false)
                json.put("errorCode", "NO_PAIRED_DEVICES")
                json.put("error", "কোনো ব্লুটুথ প্রিন্টার পেয়ার করা নেই। নিচের স্ক্যানার দিয়ে প্রিন্টারটি পেয়ার করুন।")
                return json.toString()
            }

            var candidate: BluetoothDevice? = null
            for (dev in bondedList) {
                if (isLikelyThermalPrinterName(dev.name ?: "")) {
                    candidate = dev
                    break
                }
            }
            if (candidate == null && bondedList.size == 1) {
                candidate = bondedList[0]
            }

            val target = candidate
            if (target == null) {
                json.put("success", false)
                json.put("errorCode", "MULTIPLE_DEVICES_SELECT_REQUIRED")
                json.put("error", "একাধিক ব্লুটুথ ডিভাইস পেয়ার করা আছে। তালিকা থেকে আপনার প্রিন্টারটি সিলেক্ট করুন।")
                json.put("devices", buildDevicesJsonArray(bondedList))
                return json.toString()
            }

            if (autoConnectSocket) {
                return connectBluetoothPrinterByAddress(target.address ?: "")
            }

            json.put("success", true)
            json.put("name", target.name ?: "Bluetooth Printer")
            json.put("address", target.address ?: "")
            return json.toString()
        } catch (e: Exception) {
            Log.w("VoterApp", "findPairedThermalPrinter error", e)
            json.put("success", false)
            json.put("errorCode", "UNKNOWN_ERROR")
            json.put("error", "ব্লুটুথ প্রিন্টার খোঁজায় সমস্যা হয়েছে।")
            return json.toString()
        }
    }

    @SuppressLint("MissingPermission")
    fun sendEscPosOverBluetoothDetailed(
        base64Payload: String,
        targetAddress: String,
        progressRequestId: String = ""
    ): String {
        val json = JSONObject()
        synchronized(btLock) {
            try {
                if (!hasBluetoothConnectPermission()) {
                    json.put("success", false)
                    json.put("errorCode", "PERMISSION_DENIED")
                    json.put("error", "ব্লুটুথ অনুমতি (Nearby Devices) দেওয়া নেই।")
                    return json.toString()
                }

                val bytes = Base64.decode(base64Payload, Base64.DEFAULT)
                val adapter = getBluetoothAdapter()
                if (adapter == null) {
                    json.put("success", false)
                    json.put("errorCode", "NO_ADAPTER")
                    json.put("error", "এই ফোনে ব্লুটুথ হার্ডওয়্যার পাওয়া যায়নি।")
                    return json.toString()
                }
                if (!adapter.isEnabled) {
                    json.put("success", false)
                    json.put("errorCode", "BLUETOOTH_DISABLED")
                    json.put("error", "ফোনের ব্লুটুথ বন্ধ আছে। আগে ব্লুটুথ চালু (ON) করুন।")
                    return json.toString()
                }

                val bondedList: List<BluetoothDevice> = adapter.bondedDevices?.toList() ?: emptyList()

                var matchedDevice: BluetoothDevice? = null
                if (targetAddress.isNotBlank()) {
                    for (dev in bondedList) {
                        if (dev.address.equals(targetAddress.trim(), ignoreCase = true)) {
                            matchedDevice = dev
                            break
                        }
                    }
                    if (matchedDevice == null) {
                        try {
                            matchedDevice = adapter.getRemoteDevice(targetAddress.trim().uppercase())
                        } catch (ignored: Exception) {}
                    }
                }

                var likelyPrinter: BluetoothDevice? = null
                for (dev in bondedList) {
                    if (isLikelyThermalPrinterName(dev.name ?: "")) {
                        likelyPrinter = dev
                        break
                    }
                }

                val fallbackFirst: BluetoothDevice? = if (bondedList.isNotEmpty()) bondedList[0] else null
                val device: BluetoothDevice? = matchedDevice
                    ?: activeBtDevice
                    ?: likelyPrinter
                    ?: fallbackFirst

                if (device == null) {
                    json.put("success", false)
                    json.put("errorCode", "NO_PAIRED_DEVICES")
                    json.put("error", "কোনো পেয়ার করা ব্লুটুথ প্রিন্টার পাওয়া যায়নি।")
                    return json.toString()
                }

                var attempt = 0
                var lastWriteErr: Exception? = null
                while (attempt < 2) {
                    attempt++
                    try {
                        var currentSocket: BluetoothSocket? = activeBtSocket
                        val currentDevice: BluetoothDevice? = activeBtDevice
                        if (currentSocket == null || !currentSocket.isConnected || !currentDevice?.address.equals(device.address, ignoreCase = true)) {
                            try {
                                currentSocket?.close()
                            } catch (ignored: Exception) {}
                            activeBtSocket = null
                            val createdSocket = connectRfcommSocket(device, adapter)
                            activeBtSocket = createdSocket
                            activeBtDevice = device
                            currentSocket = createdSocket
                            dispatchJsCustomEvent(
                                "voter_bt_connection_changed",
                                JSONObject()
                                    .put("connected", true)
                                    .put("name", device.name ?: "Bluetooth Printer")
                                    .put("address", device.address ?: "")
                            )
                        }

                        val bufferedOut = BufferedOutputStream(currentSocket.outputStream, 4096)
                        val chunkSize = 512
                        var offset = 0
                        var lastReportedPct = -1
                        val totalLen = maxOf(1, bytes.size)

                        while (offset < bytes.size) {
                            val end = minOf(offset + chunkSize, bytes.size)
                            bufferedOut.write(bytes, offset, end - offset)
                            bufferedOut.flush()
                            offset = end

                            if (progressRequestId.isNotEmpty()) {
                                val pct = minOf(99, (offset * 100) / totalLen)
                                if (pct - lastReportedPct >= 8 || offset == bytes.size) {
                                    lastReportedPct = pct
                                    dispatchJsCustomEvent(
                                        "voter_bt_print_progress",
                                        JSONObject()
                                            .put("requestId", progressRequestId)
                                            .put("percent", pct)
                                    )
                                }
                            }

                            if (offset < bytes.size) {
                                Thread.sleep(5)
                            }
                        }
                        bufferedOut.flush()
                        Thread.sleep(70)

                        if (progressRequestId.isNotEmpty()) {
                            dispatchJsCustomEvent(
                                "voter_bt_print_progress",
                                JSONObject()
                                    .put("requestId", progressRequestId)
                                    .put("percent", 100)
                            )
                        }

                        json.put("success", true)
                        json.put("name", device.name ?: "Bluetooth Printer")
                        json.put("address", device.address ?: "")
                        return json.toString()
                    } catch (e: Exception) {
                        lastWriteErr = e
                        Log.w("VoterApp", "Bluetooth write attempt $attempt failed: ${e.message}")
                        try {
                            activeBtSocket?.close()
                        } catch (ignored: Exception) {}
                        activeBtSocket = null
                    }
                }

                Log.e("VoterApp", "sendEscPosOverBluetoothDetailed failed after retry", lastWriteErr)
                dispatchJsCustomEvent(
                    "voter_bt_connection_changed",
                    JSONObject().put("connected", false)
                )
                json.put("success", false)
                json.put("errorCode", "PRINT_FAILED")
                json.put("error", "প্রিন্টারে ডাটা পাঠানো যায়নি। প্রিন্টারটি অন আছে, কাগজ আছে ও ফোনের কাছাকাছি আছে কিনা দেখুন।")
                return json.toString()
            } catch (e: Exception) {
                Log.e("VoterApp", "sendEscPosOverBluetoothDetailed error", e)
                try {
                    activeBtSocket?.close()
                } catch (ignored: Exception) {}
                activeBtSocket = null
                json.put("success", false)
                json.put("errorCode", "PRINT_FAILED")
                json.put("error", "ব্লুটুথ প্রিন্টে সমস্যা হয়েছে: ${e.message ?: "আবার চেষ্টা করুন"}")
                return json.toString()
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun sendEscPosOverBluetooth(base64Payload: String, targetAddress: String): Boolean {
        return try {
            val res = sendEscPosOverBluetoothDetailed(base64Payload, targetAddress)
            JSONObject(res).optBoolean("success", false)
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Show Android System Notification when a new APK Update is available
     */
    fun postUpdateSystemNotification(versionName: String, apkUrl: String) {
        if (notifiedUpdateVersion == versionName) return
        notifiedUpdateVersion = versionName

        try {
            val channelId = "voter_app_updates"
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    channelId,
                    "অ্যাপ আপডেট নোটিফিকেশন",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "ইউনিয়ন ভোটার অ্যাপের নতুন আপডেট আসলে নোটিফিকেশন দেখায়"
                }
                nm.createNotificationChannel(channel)
            }

            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("update_apk_url", apkUrl)
            }
            val pendingIntent = PendingIntent.getActivity(
                this,
                2026,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val notification = NotificationCompat.Builder(this, channelId)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("🚀 অ্যাপের নতুন আপডেট এসেছে (v$versionName)")
                .setContentText("নতুন ফিচার পেতে অ্যাপের ভেতরে ঢুকে এখনই আপডেট করুন।")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            nm.notify(2026, notification)
        } catch (e: Exception) {
            Log.w("VoterApp", "Failed to show update notification", e)
        }
    }

    private fun buildDownloadStateJson(): String {
        val json = JSONObject()
        json.put("status", dlStatus)
        json.put("versionName", dlVersion)
        json.put("apkUrl", dlUrl)
        json.put("downloadedBytes", dlBytes)
        json.put("totalBytes", dlTotal)
        json.put("percent", dlPercent)
        json.put("speedBps", dlSpeedBps)
        json.put("errorMessage", dlError)
        json.put("fileName", dlFileName)
        return json.toString()
    }

    private fun emitDownloadProgressToWeb() {
        val payload = buildDownloadStateJson()
        val quoted = JSONObject.quote(payload)
        runOnUiThread {
            try {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('voter_apk_download_progress', { detail: JSON.parse($quoted) }));",
                    null
                )
            } catch (ignored: Exception) {}
        }
    }

    private fun resolveApkFileForVersion(versionName: String): File {
        val safeVer = versionName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "latest" }
        val dir: File = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
        if (!dir.exists()) dir.mkdirs()
        return File(dir, "Hoglabunia-Voter-App-v$safeVer.apk")
    }

    @Suppress("DEPRECATION")
    private fun isApkPackageValid(file: File): Boolean {
        return try {
            if (!file.exists() || file.length() < 100_000L) return false
            val archiveInfo = packageManager.getPackageArchiveInfo(file.absolutePath, 0)
            archiveInfo != null
        } catch (e: Exception) {
            file.exists() && file.length() > 500_000L
        }
    }

    private fun hasExistingApkForVersion(versionName: String): Boolean {
        return try {
            val file = resolveApkFileForVersion(versionName)
            isApkPackageValid(file)
        } catch (e: Exception) {
            false
        }
    }

    private fun fetchTextFollowingRedirects(rawUrl: String, acceptHeader: String = "application/json, */*"): String? {
        var conn: HttpURLConnection? = null
        try {
            var currentUrl = URL(rawUrl)
            for (redirects in 0..10) {
                conn = (currentUrl.openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 12000
                    readTimeout = 15000
                    useCaches = false
                    setRequestProperty("Cache-Control", "no-cache")
                    setRequestProperty("User-Agent", "VoterAppAndroid/${getInstalledVersionName()}")
                    setRequestProperty("Accept", acceptHeader)
                }
                conn.connect()
                val code = conn.responseCode
                if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                    code == HttpURLConnection.HTTP_MOVED_TEMP ||
                    code == HttpURLConnection.HTTP_SEE_OTHER ||
                    code == 307 ||
                    code == 308
                ) {
                    val loc = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (loc.isNullOrBlank() || redirects >= 10) return null
                    currentUrl = URL(currentUrl, loc)
                    continue
                }
                if (code !in 200..299) {
                    conn.disconnect()
                    return null
                }
                val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                conn.disconnect()
                return body
            }
        } catch (e: Exception) {
            Log.w("VoterApp", "fetchTextFollowingRedirects failed for $rawUrl: ${e.message}")
            try { conn?.disconnect() } catch (ignored: Exception) {}
        }
        return null
    }

    /**
     * Native Kotlin GitHub Release & CDN version.json Checker (Zero CORS, Zero Carrier API Rate Limit!)
     */
    fun checkLatestReleaseNativeAsync(repoSlug: String) {
        val cleanRepo = repoSlug.trim().ifBlank { "rahatshari/hoglabunia-union-voter" }
        Thread {
            val resultJson = JSONObject()
            try {
                // 1. Direct GitHub Release Asset CDN version.json (unlimited quota, follows 302 redirect natively!)
                val cdnUrl = "https://github.com/$cleanRepo/releases/latest/download/version.json?t=${System.currentTimeMillis()}"
                val cdnText = fetchTextFollowingRedirects(cdnUrl)
                if (!cdnText.isNullOrBlank()) {
                    try {
                        val parsed = JSONObject(cdnText)
                        val vName = parsed.optString("versionName", "").removePrefix("v").trim()
                        val vCode = parsed.optInt("versionCode", 0)
                        if (vName.isNotEmpty() || vCode > 0) {
                            resultJson.put("versionJson", parsed)
                        }
                    } catch (ignored: Exception) {}
                }

                // 2. GitHub Releases REST API (rich release notes & exact asset URLs)
                val apiUrl = "https://api.github.com/repos/$cleanRepo/releases/latest"
                val apiText = fetchTextFollowingRedirects(apiUrl, "application/vnd.github+json")
                if (!apiText.isNullOrBlank()) {
                    try {
                        val relObj = JSONObject(apiText)
                        if (relObj.optString("tag_name", "").isNotBlank()) {
                            resultJson.put("githubRelease", relObj)
                        }
                    } catch (ignored: Exception) {}
                }

                resultJson.put("success", resultJson.has("versionJson") || resultJson.has("githubRelease"))
            } catch (e: Exception) {
                resultJson.put("success", false)
            }

            val payload = resultJson.toString()
            val quoted = JSONObject.quote(payload)
            runOnUiThread {
                try {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('voter_native_release_info', { detail: JSON.parse($quoted) }));",
                            null
                        )
                    }
                } catch (ignored: Exception) {}
            }
        }.start()
    }

    private fun updateDownloadSystemNotification(
        versionName: String,
        percent: Int,
        indeterminate: Boolean,
        completed: Boolean = false
    ) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channelId = "voter_apk_download_channel"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    channelId,
                    "অ্যাপ আপডেট ডাউনলোড",
                    NotificationManager.IMPORTANCE_LOW
                )
                nm.createNotificationChannel(channel)
            }
            if (completed) {
                nm.cancel(2027)
                return
            }
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pi = PendingIntent.getActivity(
                this,
                2027,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val builder = NotificationCompat.Builder(this, channelId)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("⬇️ আপডেট ডাউনলোড হচ্ছে (v$versionName)")
                .setContentText(if (indeterminate) "সার্ভারের সাথে সংযোগ হচ্ছে..." else "$percent% সম্পন্ন")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(100, percent.coerceIn(0, 100), indeterminate)
                .setContentIntent(pi)
            nm.notify(2027, builder.build())
        } catch (ignored: Exception) {}
    }

    private fun cancelInAppApkDownload() {
        activeDownloadCancelled.set(true)
        if (dlStatus == "downloading") {
            dlStatus = "cancelled"
            dlSpeedBps = 0L
            emitDownloadProgressToWeb()
            updateDownloadSystemNotification(dlVersion, 0, false, completed = true)
        }
    }

    private fun normalizeDirectApkUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        val driveFileRegex = Regex("drive\\.google\\.com/file/d/([a-zA-Z0-9_-]+)", RegexOption.IGNORE_CASE)
        val fileMatch = driveFileRegex.find(trimmed)
        if (fileMatch != null) {
            val id = fileMatch.groupValues[1]
            return "https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t"
        }
        val driveIdRegex = Regex("drive\\.google\\.com/(?:open|uc)\\?.*?[?&]?id=([a-zA-Z0-9_-]+)", RegexOption.IGNORE_CASE)
        val idMatch = driveIdRegex.find(trimmed)
        if (idMatch != null) {
            val id = idMatch.groupValues[1]
            return "https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t"
        }
        if (trimmed.contains("dropbox.com/", ignoreCase = true)) {
            if (trimmed.contains("dl=0")) return trimmed.replace("dl=0", "dl=1")
            if (!trimmed.contains("dl=1")) return if (trimmed.contains("?")) "$trimmed&dl=1" else "$trimmed?dl=1"
        }
        return trimmed
    }

    /**
     * Built-in In-App APK Download Manager using HttpURLConnection (follows GitHub / Google Drive / CDN redirects cleanly)
     */
    fun downloadApkAndPromptInstall(apkUrl: String, versionName: String, forceRedownload: Boolean = false) {
        if (dlStatus == "downloading" && activeDownloadThread?.isAlive == true) {
            emitDownloadProgressToWeb()
            return
        }

        val effectiveUrl = normalizeDirectApkUrl(apkUrl)
        val targetFile = resolveApkFileForVersion(versionName)
        pendingApkFile = targetFile

        // Reuse valid already-downloaded APK immediately unless user clicked Force Re-download
        if (!forceRedownload && isApkPackageValid(targetFile)) {
            dlVersion = versionName
            dlUrl = effectiveUrl
            dlFileName = targetFile.name
            dlBytes = targetFile.length()
            dlTotal = dlBytes
            dlPercent = 100
            dlSpeedBps = 0L
            dlStatus = "completed"
            dlError = ""
            emitDownloadProgressToWeb()
            runOnUiThread {
                installDownloadedApk(targetFile)
            }
            return
        }

        val tempFile = File(targetFile.parentFile, "${targetFile.name}.part")

        activeDownloadCancelled.set(false)
        dlStatus = "downloading"
        dlVersion = versionName
        dlUrl = effectiveUrl
        dlBytes = 0L
        dlTotal = 0L
        dlPercent = 0
        dlSpeedBps = 0L
        dlError = ""
        dlFileName = targetFile.name
        emitDownloadProgressToWeb()
        updateDownloadSystemNotification(versionName, 0, true, completed = false)

        val worker = Thread {
            var connection: HttpURLConnection? = null
            var input: InputStream? = null
            var output: FileOutputStream? = null
            try {
                if (tempFile.exists()) tempFile.delete()

                var currentUrl = URL(effectiveUrl)
                var redirects = 0
                var conn: HttpURLConnection
                while (true) {
                    conn = (currentUrl.openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 20000
                        readTimeout = 45000
                        useCaches = false
                        setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) VoterAppAndroid/${getInstalledVersionName()}")
                        setRequestProperty("Accept", "*/*")
                    }
                    conn.connect()
                    val code = conn.responseCode
                    if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                        code == HttpURLConnection.HTTP_MOVED_TEMP ||
                        code == HttpURLConnection.HTTP_SEE_OTHER ||
                        code == 307 ||
                        code == 308
                    ) {
                        val location = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (location.isNullOrBlank() || redirects >= 10) {
                            throw Exception("রিডাইরেক্ট লিঙ্ক পাওয়া যায়নি ($code)")
                        }
                        currentUrl = URL(currentUrl, location)
                        redirects++
                        continue
                    }
                    break
                }

                connection = conn
                if (conn.responseCode !in 200..299) {
                    if (conn.responseCode == 404 || conn.responseCode == 403) {
                        throw Exception("APK ফাইলটি পাওয়া যায়নি (HTTP ${conn.responseCode})। কিছুক্ষণ পর আবার চেষ্টা করুন।")
                    }
                    throw Exception("সার্ভার ত্রুটি (HTTP ${conn.responseCode})")
                }

                val contentLenHeader = conn.getHeaderField("Content-Length")?.toLongOrNull()
                val total = contentLenHeader ?: conn.contentLength.toLong().coerceAtLeast(0L)
                dlTotal = total

                input = conn.inputStream
                output = FileOutputStream(tempFile)
                val buffer = ByteArray(16384)
                var downloaded = 0L
                var firstByte0: Byte = 0
                var firstByte1: Byte = 0
                var headerCaptured = false
                var lastEmitTime = System.currentTimeMillis()
                var lastSpeedCheckTime = lastEmitTime
                var bytesSinceLastSpeed = 0L

                while (true) {
                    if (activeDownloadCancelled.get()) {
                        throw InterruptedException("cancelled")
                    }
                    val read = input.read(buffer)
                    if (read == -1) break
                    if (!headerCaptured && read >= 2) {
                        firstByte0 = buffer[0]
                        firstByte1 = buffer[1]
                        headerCaptured = true
                    }
                    output.write(buffer, 0, read)
                    downloaded += read
                    bytesSinceLastSpeed += read

                    val now = System.currentTimeMillis()
                    if (now - lastEmitTime >= 220L) {
                        val elapsedSec = ((now - lastSpeedCheckTime).coerceAtLeast(1L)) / 1000.0
                        dlSpeedBps = (bytesSinceLastSpeed / elapsedSec).toLong()
                        lastSpeedCheckTime = now
                        bytesSinceLastSpeed = 0L

                        dlBytes = downloaded
                        dlPercent = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 99) else 0
                        emitDownloadProgressToWeb()
                        updateDownloadSystemNotification(versionName, dlPercent, total <= 0L, completed = false)
                        lastEmitTime = now
                    }
                }

                output.flush()
                output.close()
                output = null
                input.close()
                input = null
                conn.disconnect()
                connection = null

                if (activeDownloadCancelled.get() || downloaded <= 0L) {
                    if (tempFile.exists()) tempFile.delete()
                    dlStatus = "cancelled"
                    dlSpeedBps = 0L
                    emitDownloadProgressToWeb()
                    updateDownloadSystemNotification(versionName, 0, false, completed = true)
                    return@Thread
                }

                // Verify APK/ZIP magic header ('P' = 0x50, 'K' = 0x4B) + Android package integrity
                if (headerCaptured && (firstByte0 != 0x50.toByte() || firstByte1 != 0x4B.toByte())) {
                    if (tempFile.exists()) tempFile.delete()
                    throw Exception("লিঙ্কটি সরাসরি APK ফাইল নয় (HTML পেজ এসেছে)।")
                }

                if (!isApkPackageValid(tempFile)) {
                    if (tempFile.exists()) tempFile.delete()
                    throw Exception("ডাউনলোডকৃত APK ফাইলটি অসম্পূর্ণ হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।")
                }

                if (targetFile.exists()) targetFile.delete()
                val renamed = tempFile.renameTo(targetFile)
                if (!renamed) {
                    tempFile.copyTo(targetFile, overwrite = true)
                    tempFile.delete()
                }

                pendingApkFile = targetFile
                dlBytes = targetFile.length()
                if (dlTotal <= 0L) dlTotal = dlBytes
                dlPercent = 100
                dlSpeedBps = 0L
                dlStatus = "completed"
                dlError = ""
                emitDownloadProgressToWeb()
                updateDownloadSystemNotification(versionName, 100, false, completed = true)

                runOnUiThread {
                    installDownloadedApk(targetFile)
                }
            } catch (e: InterruptedException) {
                try { tempFile.delete() } catch (ignored: Exception) {}
                dlStatus = "cancelled"
                dlSpeedBps = 0L
                dlError = ""
                emitDownloadProgressToWeb()
                updateDownloadSystemNotification(versionName, 0, false, completed = true)
            } catch (e: Exception) {
                Log.e("VoterApp", "In-app APK download failed", e)
                try { tempFile.delete() } catch (ignored: Exception) {}
                dlStatus = "error"
                dlSpeedBps = 0L
                dlError = e.message ?: "ডাউনলোড ব্যর্থ হয়েছে। ইন্টারনেট পরীক্ষা করে পুনরায় চেষ্টা করুন।"
                emitDownloadProgressToWeb()
                updateDownloadSystemNotification(versionName, 0, false, completed = true)
            } finally {
                try { output?.close() } catch (ignored: Exception) {}
                try { input?.close() } catch (ignored: Exception) {}
                try { connection?.disconnect() } catch (ignored: Exception) {}
            }
        }

        activeDownloadThread = worker
        worker.start()
    }

    private fun canInstallUnknownApps(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    private fun openUnknownAppInstallSettings(pendingFile: File? = null) {
        if (pendingFile != null) {
            awaitingInstallPermissionFile = pendingFile
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")
                )
                Toast.makeText(
                    this,
                    "সরাসরি আপডেট করতে 'Allow from this source' চালু করে ব্যাক (Back) চাপুন — অটো ইন্সটল শুরু হবে!",
                    Toast.LENGTH_LONG
                ).show()
                installPermissionLauncher.launch(intent)
            } catch (e: Exception) {
                Log.w("VoterApp", "Could not launch unknown app sources via launcher, trying fallback", e)
                try {
                    val fallbackIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(fallbackIntent)
                } catch (ignored: Exception) {}
            }
        }
    }

    private fun installDownloadedApk(apkFile: File) {
        try {
            if (!apkFile.exists()) {
                Toast.makeText(this, "APK ফাইলটি পাওয়া যায়নি, পুনরায় ডাউনলোড করুন।", Toast.LENGTH_SHORT).show()
                return
            }
            if (!canInstallUnknownApps()) {
                openUnknownAppInstallSettings(apkFile)
                return
            }

            awaitingInstallPermissionFile = null

            val apkUri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(
                    this,
                    "${applicationContext.packageName}.fileprovider",
                    apkFile
                )
            } else {
                Uri.fromFile(apkFile)
            }

            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                clipData = ClipData.newRawUri("", apkUri)
                putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                putExtra(Intent.EXTRA_RETURN_RESULT, true)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(installIntent)
        } catch (e: Exception) {
            Log.e("VoterApp", "Failed to launch APK installer", e)
            Toast.makeText(
                this,
                "ইন্সটলার চালু করা যায়নি: ${e.message ?: "পুনরায় চেষ্টা করুন"}",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    override fun onDestroy() {
        activeDownloadCancelled.set(true)
        stopNearbyBluetoothScan()
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (ignored: Exception) {}
        speechRecognizer = null
        if (isBtReceiverRegistered) {
            try {
                unregisterReceiver(bluetoothEventReceiver)
            } catch (ignored: Exception) {}
            isBtReceiverRegistered = false
        }
        try {
            activeBtSocket?.close()
        } catch (ignored: Exception) {}
        try {
            btExecutor.shutdownNow()
        } catch (ignored: Exception) {}
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    /**
     * Share a Base64-encoded JPG/PNG image natively via Android Share Sheet (WhatsApp, Messenger, imo, etc.)
     * using FileProvider with proper ClipData + read URI permission grants.
     */
    private fun shareBase64ImageNative(
        base64Data: String,
        fileName: String,
        mimeType: String,
        title: String,
        captionText: String
    ): Boolean {
        return try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            if (bytes.isEmpty()) return false

            val cleanMime = mimeType.substringBefore(";").trim().ifBlank { "image/jpeg" }
            val defaultExt = if (cleanMime.equals("image/png", ignoreCase = true)) ".png" else ".jpg"
            val rawSafe = fileName
                .replace(Regex("[^\\u0980-\\u09FFa-zA-Z0-9._-]"), "_")
                .ifBlank { "voter_slip$defaultExt" }
            val safeName = if (rawSafe.endsWith(".jpg", ignoreCase = true) ||
                rawSafe.endsWith(".jpeg", ignoreCase = true) ||
                rawSafe.endsWith(".png", ignoreCase = true)
            ) {
                rawSafe
            } else {
                "$rawSafe$defaultExt"
            }

            val shareDir = File(cacheDir, "shared_slips")
            if (!shareDir.exists()) {
                shareDir.mkdirs()
            }

            // Keep cache folder clean by pruning temporary shared slips older than 24 hours
            val cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L
            shareDir.listFiles()?.forEach { old ->
                try {
                    if (old.isFile && old.lastModified() < cutoff) {
                        old.delete()
                    }
                } catch (ignored: Exception) {}
            }

            val outFile = File(shareDir, safeName)
            FileOutputStream(outFile).use { it.write(bytes) }

            val imageUri: Uri = FileProvider.getUriForFile(
                this,
                "${applicationContext.packageName}.fileprovider",
                outFile
            )

            val chooserTitle = title.trim().ifBlank { "ভোটার স্লিপ ফটো শেয়ার করুন" }
            runOnUiThread {
                try {
                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                        type = cleanMime
                        putExtra(Intent.EXTRA_STREAM, imageUri)
                        if (title.isNotBlank()) {
                            putExtra(Intent.EXTRA_SUBJECT, title)
                        }
                        if (captionText.isNotBlank()) {
                            putExtra(Intent.EXTRA_TEXT, captionText)
                        }
                        clipData = ClipData.newRawUri(safeName, imageUri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    val chooser = Intent.createChooser(sendIntent, chooserTitle).apply {
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(chooser)
                } catch (e: Exception) {
                    Log.e("VoterApp", "shareBase64ImageNative chooser error", e)
                    Toast.makeText(
                        this@MainActivity,
                        "ছবি শেয়ার করা যায়নি, আবার চেষ্টা করুন",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
            true
        } catch (e: Exception) {
            Log.e("VoterApp", "shareBase64ImageNative error", e)
            false
        }
    }

    /**
     * Native JavaScript Interface exposed to Web code as `window.AndroidNative`
     */
    inner class WebAppInterface(private val context: Context) {
        @JavascriptInterface
        fun showToast(message: String) {
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
        }

        @JavascriptInterface
        fun vibrate(durationMs: Long) {
            @Suppress("DEPRECATION")
            val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE))
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(durationMs)
                }
            }
        }

        @JavascriptInterface
        fun getAndroidVersion(): String {
            return "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"
        }

        @JavascriptInterface
        fun getAppVersionCode(): Int {
            return getInstalledVersionCode().toInt()
        }

        @JavascriptInterface
        fun getAppVersionName(): String {
            return getInstalledVersionName()
        }

        @JavascriptInterface
        fun printHtml(htmlContent: String, jobName: String) {
            executeNativePrintHtml(htmlContent, jobName)
        }

        @JavascriptInterface
        fun getPairedPrinterInfo(): String {
            return findPairedThermalPrinter(false)
        }

        @JavascriptInterface
        fun getPairedBluetoothDevices(): String {
            return getPairedBluetoothDevicesJson()
        }

        @JavascriptInterface
        fun getConnectedPrinterStatus(): String {
            return getConnectedPrinterStatusJson()
        }

        @JavascriptInterface
        fun connectPairedPrinter(): String {
            return findPairedThermalPrinter(true)
        }

        @JavascriptInterface
        fun connectPrinterByAddress(address: String): String {
            return connectBluetoothPrinterByAddress(address)
        }

        @JavascriptInterface
        fun connectPrinterAsync(requestId: String, address: String) {
            btExecutor.execute {
                val res = connectBluetoothPrinterByAddress(address)
                dispatchBtAsyncResult(requestId, res)
            }
        }

        @JavascriptInterface
        fun pairAndConnectPrinterAsync(requestId: String, address: String) {
            pairAndConnectBluetoothPrinterAsync(requestId, address)
        }

        @JavascriptInterface
        fun disconnectPrinter() {
            btExecutor.execute {
                synchronized(btLock) {
                    try {
                        activeBtSocket?.close()
                    } catch (ignored: Exception) {}
                    activeBtSocket = null
                    activeBtDevice = null
                }
                dispatchJsCustomEvent(
                    "voter_bt_connection_changed",
                    JSONObject().put("connected", false)
                )
            }
        }

        @JavascriptInterface
        fun printEscPosBase64(base64Data: String, address: String): Boolean {
            return sendEscPosOverBluetooth(base64Data, address)
        }

        @JavascriptInterface
        fun printEscPosBase64Detailed(base64Data: String, address: String): String {
            return sendEscPosOverBluetoothDetailed(base64Data, address)
        }

        @JavascriptInterface
        fun printEscPosAsync(requestId: String, base64Data: String, address: String) {
            btExecutor.execute {
                val res = sendEscPosOverBluetoothDetailed(base64Data, address, requestId)
                dispatchBtAsyncResult(requestId, res)
            }
        }

        @JavascriptInterface
        fun requestEnableBluetooth() {
            promptEnableBluetoothInApp()
        }

        @JavascriptInterface
        fun startBluetoothScan(): String {
            return startNearbyBluetoothScanJson()
        }

        @JavascriptInterface
        fun stopBluetoothScan() {
            stopNearbyBluetoothScan()
        }

        @JavascriptInterface
        fun openBluetoothSettings() {
            runOnUiThread {
                openBluetoothSettingsScreen()
            }
        }

        @JavascriptInterface
        fun requestBluetoothPermissions() {
            runOnUiThread {
                requestRuntimePermissions()
            }
        }

        @JavascriptInterface
        fun checkLatestReleaseNative(repoSlug: String) {
            checkLatestReleaseNativeAsync(repoSlug)
        }

        @JavascriptInterface
        fun showUpdateNotification(versionName: String, apkUrl: String) {
            postUpdateSystemNotification(versionName, apkUrl)
        }

        @JavascriptInterface
        fun downloadAndInstallApk(apkUrl: String, versionName: String) {
            downloadApkAndPromptInstall(apkUrl, versionName, forceRedownload = false)
        }

        @JavascriptInterface
        fun forceRedownloadAndInstallApk(apkUrl: String, versionName: String) {
            downloadApkAndPromptInstall(apkUrl, versionName, forceRedownload = true)
        }

        @JavascriptInterface
        fun cancelApkDownload() {
            cancelInAppApkDownload()
        }

        @JavascriptInterface
        fun getApkDownloadState(): String {
            return buildDownloadStateJson()
        }

        @JavascriptInterface
        fun hasDownloadedApk(versionName: String): Boolean {
            return hasExistingApkForVersion(versionName)
        }

        @JavascriptInterface
        fun installDownloadedApk(versionName: String): Boolean {
            val target = resolveApkFileForVersion(versionName)
            val fallback = pendingApkFile
            val fileToInstall = when {
                isApkPackageValid(target) -> target
                fallback != null && isApkPackageValid(fallback) -> fallback
                else -> null
            } ?: return false

            runOnUiThread {
                this@MainActivity.installDownloadedApk(fileToInstall)
            }
            return true
        }

        @JavascriptInterface
        fun canInstallPackages(): Boolean {
            return canInstallUnknownApps()
        }

        @JavascriptInterface
        fun openInstallPermissionSettings() {
            runOnUiThread {
                openUnknownAppInstallSettings(pendingApkFile)
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                } catch (e: Exception) {
                    Log.e("VoterApp", "openExternalUrl error: $url", e)
                    Toast.makeText(context, "লিংকটি ওপেন করা যায়নি", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String) {
            runOnUiThread {
                try {
                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, title)
                        putExtra(Intent.EXTRA_TEXT, text)
                    }
                    startActivity(Intent.createChooser(sendIntent, title))
                } catch (e: Exception) {
                    Log.e("VoterApp", "shareText error", e)
                }
            }
        }

        @JavascriptInterface
        fun shareBase64Image(
            base64Data: String,
            fileName: String,
            mimeType: String,
            title: String,
            captionText: String
        ): Boolean {
            return shareBase64ImageNative(base64Data, fileName, mimeType, title, captionText)
        }

        @JavascriptInterface
        fun startVoiceRecognition(lang: String) {
            runOnUiThread {
                startEnhancedVoiceSearch(lang)
            }
        }

        @JavascriptInterface
        fun stopVoiceRecognition() {
            runOnUiThread {
                stopInAppSpeechRecognizer()
            }
        }

        @JavascriptInterface
        fun cancelVoiceRecognition() {
            runOnUiThread {
                cancelInAppSpeechRecognizer()
            }
        }

        @JavascriptInterface
        fun saveBase64File(base64Data: String, fileName: String, mimeType: String): Boolean {
            return try {
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                val safeName = fileName.replace(Regex("[^\\u0980-\\u09FFa-zA-Z0-9._-]"), "_").ifBlank { "export.dat" }
                val cleanMime = mimeType.substringBefore(";").ifBlank { "application/octet-stream" }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    if (cleanMime.startsWith("image/", ignoreCase = true)) {
                        val imgValues = ContentValues().apply {
                            put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                            put(MediaStore.Images.Media.MIME_TYPE, cleanMime)
                            put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/VoterSlips")
                        }
                        val imgUri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, imgValues)
                        if (imgUri != null) {
                            contentResolver.openOutputStream(imgUri)?.use { it.write(bytes) }
                            runOnUiThread {
                                Toast.makeText(context, "গ্যালারিতে ছবি সেভ হয়েছে: $safeName", Toast.LENGTH_LONG).show()
                            }
                            return true
                        }
                    }

                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, cleanMime)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    if (uri != null) {
                        contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                        runOnUiThread {
                            Toast.makeText(context, "ডাউনলোড ফোল্ডারে সেভ হয়েছে: $safeName", Toast.LENGTH_LONG).show()
                        }
                        return true
                    }
                }

                val dir = if (cleanMime.startsWith("image/", ignoreCase = true)) {
                    getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: filesDir
                } else {
                    getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
                }
                if (!dir.exists()) dir.mkdirs()
                val outFile = File(dir, safeName)
                FileOutputStream(outFile).use { it.write(bytes) }
                runOnUiThread {
                    Toast.makeText(context, "ফাইল সেভ হয়েছে: $safeName", Toast.LENGTH_LONG).show()
                }
                true
            } catch (e: Exception) {
                Log.e("VoterApp", "saveBase64File error", e)
                false
            }
        }
    }
}
