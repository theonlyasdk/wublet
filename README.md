<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/wublet-banner.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/wublet-banner-light.png">
    <img src="assets/wublet-banner.png" alt="Wublet" width="560">
  </picture>
</p>

<p align="center">
  <a href="https://theonlyasdk.github.io/wublet/"><strong>Website &amp; Live EQ Demo</strong></a> ·
  <a href="https://github.com/theonlyasdk/wublet/releases/latest"><strong>Download Latest Release</strong></a>
</p>

A Windows desktop equalizer with a Rust audio engine and a Tauri interface. It includes stereo parametric EQ, adaptive bass, treble, a live spectrum, per-output presets, and a reorderable effects rack.

**Stereo Width** and **Spatial Expander** show the stereo output on a live vectorscope. Add **Spectrogram** from the Effects menu to see separate left and right frequency histories.

<p align="center">
  <img src="assets/screenshot.png" alt="Wublet interface" width="800">
</p>

## Getting started

1. Install [VB-CABLE](https://vb-audio.com/Cable/).
2. Download and launch Wublet from the [Releases](https://github.com/theonlyasdk/wublet/releases) page, then click **Set up audio**. (Wublet finds the virtual cable, keeps the selected listening output or uses the Windows default, and switches Windows playback to the cable.)
3. Play music and check the Wublet meters.
4. Turn the **Bass** knob or double-click the graph to add a band. Pair Bluetooth headphones in Windows before choosing them as the listening output.

## Run from source (Windows 11 x64)

Install Node.js, the Rust MSVC toolchain, Visual Studio C++ build tools, and WebView2. From this directory:

```powershell
npm ci
npm run tauri dev
```

## FAQ

**What happens when I close the window?**  
Closing the window hides the app to the tray and playback continues. You can change this behavior in Settings or from the tray icon menu.

**How does quitting affect my Windows audio output?**  
Quitting from the tray restores the previous Windows playback defaults after automatic setup. If you routed audio manually, switch Windows back to a physical output before quitting.

**Why isn't an app's audio going through Wublet?**  
Apps routed directly to another output play outside this signal path.

**How do the virtual device, Bass control, and limiter work?**  
The virtual endpoint's shared-mode mix feeds the EQ. The Bass control uses available headroom to bring up the lows and reduces the requested boost as peaks approach the limit. The output limiter remains active during bypass.

**Windows shows "Windows protected your PC" — is it safe?**  
Yes. Wublet is an open-source indie app without an EV code-signing certificate yet, so Windows SmartScreen warns on new releases. Click **More info** → **Run anyway**, or verify your download against `SHA256SUMS.txt` on the [Releases](https://github.com/theonlyasdk/wublet/releases) page.

## Roadmap

- [ ] Bundled virtual audio driver (removes the need to install VB-CABLE)
- [ ] Signed driver installer
- [ ] Isolated VST3 plugin host
- [ ] Hardware verification (Bluetooth playback, device switching, underrun rate, and end-to-end latency)

## License

Licensed under the [MIT License](LICENSE) (see [NOTICE](NOTICE) for third-party credits). The **Wublet** name and logo are reserved, so please use a different name and icon if you distribute a fork.
