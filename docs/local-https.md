# WebGPU over the local network

Plain HTTP on a LAN IP can open the editor, but WebGPU needs a secure context. Use the HTTPS development server below. It runs beside the regular HTTP server and does not publish the app to the Internet.

## On the host

Install [mkcert](https://github.com/FiloSottile/mkcert) using its instructions for your system. On macOS:

```sh
brew install mkcert
npm run dev:https
```

Keep this process running. It serves the app on **HTTPS port 8443** and a setup page on **HTTP port 8442**, with the current private LAN addresses printed in the terminal. Run it again after the host IP changes to refresh the certificate. Allow these ports on your private network if the host firewall requires it.

The script creates a dedicated development authority in `~/.zbuild/https/ca` and a server certificate in `~/.zbuild/https`. It does not automatically change OS trust. The setup server exposes only instructions and the **public** certificate. Private keys stay outside the repository and public directory; never share `rootCA-key.pem` or `server-key.pem`. No certificate is committed to GitHub.

## On the other computer

1. Open the printed setup URL, such as `http://192.168.1.102:8442/`, and download the public certificate.
2. Compare its SHA-256 fingerprint with the host terminal. Trust it using the Windows, Mac or Linux instructions on that page, then restart the browser. Installing this authority changes which certificates your computer trusts; remove it from that trust store when testing ends.
3. Open the printed app URL, such as `https://192.168.1.102:8443/`. There should be no certificate warning. The HTTPS `/__lan` page checks whether the browser provides a WebGPU adapter.
4. Export the project JSON from your old HTTP address and import it at the HTTPS address. Browser storage is separate for each origin and each device; HTTPS does not transfer a plan automatically.

On Windows, the certificate wizard can install into **Current User → Trusted Root Certification Authorities**. On macOS, import into **Keychain Access → login**, open the certificate and set its **SSL** trust policy. A managed computer may require an administrator. See [Apple's certificate trust instructions](https://support.apple.com/en-gu/guide/keychain-access/kyca11871/mac) and [Microsoft's certificate store documentation](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/certutil).

If HTTPS opens correctly but no adapter is available, check browser compatibility, GPU drivers and hardware acceleration. Certificate trust cannot add GPU support. Do not disable browser security or change WebGPU flags to work around an HTTP origin.

An alternative is to clone the repository on the other computer and run `npm ci` followed by `npm run dev` there: that computer's `http://localhost:5173` is already a secure context for WebGPU. Import your exported project JSON to continue the same plan.

The [Vite HTTPS configuration](https://vite.dev/config/server-options.html#server-https) accepts the generated certificate; application rendering remains on the visiting computer's GPU.
