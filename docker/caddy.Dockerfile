# Caddy for the tls profile. With CADDY_DNS_PROVIDER set (e.g. cloudflare, ionos), compose.yaml asks for
# the `dns` stage, which builds in the matching github.com/caddy-dns/<provider> module for ACME DNS-01.
# Without it, this is the stock Caddy image.
ARG CADDY_VERSION=2.10.2

FROM caddy:${CADDY_VERSION} AS stock

FROM caddy:${CADDY_VERSION}-builder AS build
ARG CADDY_DNS_PROVIDER=
RUN xcaddy build --output /out/caddy --with "github.com/caddy-dns/${CADDY_DNS_PROVIDER}"

FROM stock AS dns
COPY --from=build /out/caddy /usr/bin/caddy

# Last, so that it's the one built when no stage is asked for.
FROM stock
