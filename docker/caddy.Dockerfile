# Caddy for the tls profile. With CADDY_DNS_PROVIDER set (e.g. cloudflare, ionos),
# the matching github.com/caddy-dns/<provider> module is built in for ACME DNS-01.
# Without it, this is the stock Caddy binary.
ARG CADDY_VERSION=2.10.2

FROM caddy:${CADDY_VERSION} AS stock

FROM caddy:${CADDY_VERSION}-builder AS build
ARG CADDY_DNS_PROVIDER=
COPY --from=stock /usr/bin/caddy /out/caddy
RUN if [ -n "$CADDY_DNS_PROVIDER" ]; then \
      xcaddy build --output /out/caddy --with "github.com/caddy-dns/${CADDY_DNS_PROVIDER}"; \
    fi

FROM caddy:${CADDY_VERSION}
COPY --from=build /out/caddy /usr/bin/caddy
