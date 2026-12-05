/**
 * `/wp-admin`, `/wp-admin/*`, and `/wp-login.php` static asset server + clean HTML fallback shell.
 */
import { escapeHtml, type FumiAdminAsset } from "../ports.ts"

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8"
}

const contentTypeForPath = (filePath: string): string => {
  const dotIdx = filePath.lastIndexOf(".")
  const ext = dotIdx >= 0 ? filePath.slice(dotIdx).toLowerCase() : ""
  return MIME_BY_EXT[ext] ?? "application/octet-stream"
}

const loadNodeFsHelpers = async () => {
  if (typeof process === "undefined" || !process.versions?.node) return null
  try {
    const fsMod = `node:${"fs"}`
    const pathMod = `node:${"path"}`
    const urlMod = `node:${"url"}`
    const [fs, path, url] = await Promise.all([
      import(/* @vite-ignore */ fsMod) as Promise<typeof import("node:fs")>,
      import(/* @vite-ignore */ pathMod) as Promise<typeof import("node:path")>,
      import(/* @vite-ignore */ urlMod) as Promise<typeof import("node:url")>
    ])
    return { fs, path, fileURLToPath: url.fileURLToPath }
  } catch {
    return null
  }
}

const buildFallbackShellHtml = (opts: {
  readonly isLogin: boolean
  readonly siteTitle: string
  readonly siteUrl: string
}): string => {
  const title = opts.isLogin ? `Log In — ${opts.siteTitle}` : `Dashboard — ${opts.siteTitle} Admin`
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f0f0f1;color:#1d2327;min-height:100vh;display:flex;align-items:center;justify-content:center;}
    .fumi-shell{background:#fff;border:1px solid #c3c4c7;border-radius:4px;max-width:440px;width:92%;padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.04);}
    .fumi-shell h1{margin:0 0 8px;font-size:20px;color:#1d2327;}
    .fumi-shell p{margin:0 0 16px;color:#50575e;font-size:14px;line-height:1.5;}
    .fumi-shell label{display:block;font-size:13px;font-weight:600;margin-bottom:4px;}
    .fumi-shell input{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #8c8f94;border-radius:4px;margin-bottom:14px;font-size:14px;}
    .fumi-shell button{background:#2271b1;color:#fff;border:0;border-radius:4px;padding:9px 16px;font-size:14px;cursor:pointer;font-weight:600;}
    .fumi-shell button:hover{background:#135e96;}
    .fumi-meta{margin-top:16px;padding-top:12px;border-top:1px solid #dcdcde;font-size:12px;color:#646970;}
    .fumi-meta a{color:#2271b1;text-decoration:none;}
  </style>
</head>
<body data-fumi-admin="${opts.isLogin ? "login" : "app"}">
  <div id="root" class="fumi-shell">
    <h1>${escapeHtml(opts.isLogin ? `Sign in to ${opts.siteTitle}` : `${opts.siteTitle} Admin`)}</h1>
    <p>${opts.isLogin ? "Enter your Fumi credentials to access the WordPress-compatible admin console." : "Fumi WordPress 7.1.5-compatible CMS administration shell."}</p>
    ${
      opts.isLogin
        ? `<form id="fumi-login-form" method="post" action="/wp-json/fumi/v1/auth/login">
      <label for="fumi-user">Username or Email</label>
      <input id="fumi-user" name="username" type="text" required autocomplete="username" />
      <label for="fumi-pass">Password</label>
      <input id="fumi-pass" name="password" type="password" required autocomplete="current-password" />
      <button type="submit">Log In</button>
    </form>`
        : `<p>REST API ready at <code>/wp-json/wp/v2/</code> and <code>/wp-json/fumi/v1/</code>.</p>`
    }
    <div class="fumi-meta">
      <a href="/">← Back to ${escapeHtml(opts.siteTitle)}</a> &middot; <a href="/wp-json/">REST Discovery</a>
    </div>
  </div>
</body>
</html>`
}

export const handleAdminRequest = async (
  url: URL,
  opts: {
    readonly siteTitle: string
    readonly siteUrl: string
    readonly adminDistDir?: string
    readonly adminAssets?: ReadonlyMap<string, FumiAdminAsset>
  }
): Promise<Response> => {
  const pathname = url.pathname
  const isLogin = pathname === "/wp-login.php"

  // Extract relative asset path under /wp-admin/
  let relPath = "index.html"
  if (!isLogin && pathname.startsWith("/wp-admin/")) {
    const rest = pathname.slice("/wp-admin/".length)
    if (rest && !rest.endsWith("/") && rest.includes(".")) {
      relPath = rest
    }
  }

  // 1. Check in-memory adminAssets map first
  if (opts.adminAssets && opts.adminAssets.size > 0) {
    const direct =
      opts.adminAssets.get(relPath) ??
      opts.adminAssets.get(`/${relPath}`) ??
      opts.adminAssets.get(`/wp-admin/${relPath}`)
    if (direct) {
      const body = new Uint8Array(direct.bytes.byteLength)
      body.set(direct.bytes)
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": direct.contentType,
          "cache-control": relPath === "index.html" ? "no-cache" : "public, max-age=31536000, immutable"
        }
      })
    }
    const indexAsset =
      opts.adminAssets.get("index.html") ??
      opts.adminAssets.get("/index.html") ??
      opts.adminAssets.get("/wp-admin/index.html")
    if (indexAsset) {
      const body = new Uint8Array(indexAsset.bytes.byteLength)
      body.set(indexAsset.bytes)
      return new Response(body, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
      })
    }
  }

  // 2. Check adminDistDir on disk in Node/Bun runtimes (explicit or auto-detected packages/fumi/admin/dist)
  const nodeEnv = await loadNodeFsHelpers()
  if (nodeEnv) {
    try {
      const { fs, path, fileURLToPath } = nodeEnv
      let distDir: string | null = opts.adminDistDir ?? null
      if (!distDir) {
        const here = path.dirname(fileURLToPath(import.meta.url))
        const candidate = path.resolve(here, "../../admin/dist")
        if (fs.existsSync(path.join(candidate, "index.html"))) {
          distDir = candidate
        }
      }
      if (distDir) {
        const resolvedRoot = path.resolve(distDir)
        const safeRel = relPath.replace(/^\/+/, "")
        const candidate = path.resolve(resolvedRoot, safeRel)
        if (candidate.startsWith(resolvedRoot) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const bytes = fs.readFileSync(candidate)
          return new Response(new Uint8Array(bytes), {
            status: 200,
            headers: {
              "content-type": contentTypeForPath(candidate),
              "cache-control": safeRel === "index.html" ? "no-cache" : "public, max-age=31536000, immutable"
            }
          })
        }
        const indexFile = path.join(resolvedRoot, "index.html")
        if (fs.existsSync(indexFile)) {
          const bytes = fs.readFileSync(indexFile)
          return new Response(new Uint8Array(bytes), {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
          })
        }
      }
    } catch {
      // Fall through to clean HTML fallback shell
    }
  }

  // 3. Clean HTML fallback shell (always 200 HTML)
  return new Response(
    buildFallbackShellHtml({ isLogin, siteTitle: opts.siteTitle, siteUrl: opts.siteUrl }),
    {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
    }
  )
}
