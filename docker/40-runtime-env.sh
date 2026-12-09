#!/bin/sh
# La imagen oficial de nginx ejecuta /docker-entrypoint.d/*.sh antes de
# arrancar. Este script escribe env.js con las variables del contenedor, así
# la misma imagen sirve para cualquier entorno sin recompilar Angular. También
# escribe la Content-Security-Policy, que depende de los mismos valores (el
# origen de la API y el dominio de Firebase Auth).
set -e

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

cat > /usr/share/nginx/html/env.js <<EOT
window.__env = {
  urlApi: "$(json_escape "${API_URL:-}")",
  firebase: {
    apiKey: "$(json_escape "${FIREBASE_API_KEY:-}")",
    authDomain: "$(json_escape "${FIREBASE_AUTH_DOMAIN:-}")",
    projectId: "$(json_escape "${FIREBASE_PROJECT_ID:-}")",
    appId: "$(json_escape "${FIREBASE_APP_ID:-}")"
  }
};
EOT

echo "env.js generado (urlApi=${API_URL:-<vacío>})"

# ── Content-Security-Policy ────────────────────────────────────────────────
# Solo se aceptan valores con forma de origen/dominio: lo demás se descarta
# con un aviso (nunca se copia texto arbitrario a una cabecera).

# Origen (esquema://host[:puerto]) de API_URL, sin ruta.
origen_api=$(printf '%s' "${API_URL:-}" | sed -n -E 's#^(https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?)(/.*)?$#\1#p')
if [ -n "${API_URL:-}" ] && [ -z "$origen_api" ]; then
  echo "AVISO: API_URL no parece una URL http(s); la CSP no la incluye" >&2
fi

dominio_auth=$(printf '%s' "${FIREBASE_AUTH_DOMAIN:-}" | sed -n -E 's#^([A-Za-z0-9.-]+)$#\1#p')
if [ -n "${FIREBASE_AUTH_DOMAIN:-}" ] && [ -z "$dominio_auth" ]; then
  echo "AVISO: FIREBASE_AUTH_DOMAIN no parece un dominio; la CSP no lo incluye" >&2
fi
if [ -n "$dominio_auth" ]; then
  frame_src="https://$dominio_auth"
else
  frame_src="'none'"
fi

# Por qué cada origen (detalle en el README, sección "Content-Security-Policy"):
# - script-src apis.google.com: Firebase Auth carga ahí el cargador gapi para
#   signInWithPopup (iframe de comunicación con la ventana emergente).
# - style-src 'unsafe-inline': Angular inyecta los estilos de componentes en
#   <style> y el build inlinea el CSS de Google Fonts en index.html.
#   fonts.googleapis.com queda por si el build no pudo inlinearlo.
# - font-src fonts.gstatic.com: archivos de Public Sans.
# - connect-src: la API, los endpoints de Firebase Auth (inicio de sesión y
#   renovación del token) y apis.google.com (gapi envía ahí un ping gen_204
#   al abrir la ventana de Google).
# - frame-src: el iframe de Firebase Auth en el authDomain.
csp="default-src 'self'; \
script-src 'self' https://apis.google.com; \
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; \
font-src 'self' https://fonts.gstatic.com; \
img-src 'self'; \
connect-src 'self'${origen_api:+ $origen_api} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com; \
frame-src $frame_src; \
object-src 'none'; \
base-uri 'self'; \
form-action 'self'; \
frame-ancestors 'none'"

printf 'add_header Content-Security-Policy "%s" always;\n' "$csp" > /etc/nginx/snippets/csp.conf

echo "CSP generada: $csp"
