use axum::{routing::get, Router};

/// Modo servidor opcional: algun dia, para que varios clientes compartan los mismos datos. Hoy solo
/// responde `/health`. Escucha unicamente en este equipo: abrirlo a la red pide antes un control de
/// acceso.
#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new()
        .route("/health", get(|| async { "ok" }));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000")
        .await
        .expect("no se pudo bindear el puerto 3000");

    tracing::info!("backend escuchando en http://127.0.0.1:3000");
    axum::serve(listener, app).await.expect("servidor caido");
}
