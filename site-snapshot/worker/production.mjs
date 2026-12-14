// Triangul8 production Worker.
// Static assets (the production build in ../production-site) are served through
// env.ASSETS so _redirects and _headers keep applying.
//
// Host and scheme handling: any request to triangul8.ai, and any plain http
// request, gets one 301 to the same path and query on https://www.triangul8.ai.
// If that path is also a legacy URL listed in _redirects, the single 301 goes
// straight to its final page, so there is never a second hop.
const WWW = "https://www.triangul8.ai";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === "triangul8.ai" || url.protocol === "http:") {
      let target = WWW + url.pathname + url.search;
      try {
        const probe = await env.ASSETS.fetch(
          new Request(target, { method: "GET", redirect: "manual" })
        );
        const loc = probe.headers.get("location");
        if ((probe.status === 301 || probe.status === 308) && loc) {
          target = new URL(loc, WWW).toString();
        }
      } catch (_err) {
        // Fall back to the plain same-path redirect.
      }
      return Response.redirect(target, 301);
    }
    return env.ASSETS.fetch(request);
  },
};
