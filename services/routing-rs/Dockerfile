FROM rust:1-bookworm AS builder

WORKDIR /app
COPY services/routing-rs/Cargo.toml services/routing-rs/Cargo.lock* ./
RUN mkdir src && printf 'fn main() {}\n' > src/main.rs && touch src/lib.rs \
  && cargo build --release \
  && rm -rf src
COPY services/routing-rs/src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -r -s /bin/false appuser

WORKDIR /app
COPY --from=builder /app/target/release/routing-rs /usr/local/bin/routing-rs
COPY data/build /app/data/build

ENV DATA_DIR=/app/data/build \
    PORT=8080 \
    RUST_LOG=info

USER appuser
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz >/dev/null || exit 1

CMD ["routing-rs"]
