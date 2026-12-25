#!/usr/bin/env python3
"""Run the mobile site locally: web/ at the root, extension/ at /ext/ (the published site has the same layout).

Usage: python3 tools/serve-web.py [port]     then open http://localhost:8790/
"""
import http.server, os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.mjs': 'text/javascript', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}

    def translate_path(self, path):
        base, rest = ('extension', path[4:]) if path.startswith('/ext/') else ('web', path)
        self.directory = os.path.join(ROOT, base)
        return super().translate_path(rest)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    print(f'http://localhost:{port}/')
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
