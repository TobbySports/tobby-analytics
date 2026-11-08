use axum::{routing::get, Router};
use tower_http::cors::CorsLayer;

/// Modo servidor opcional: corre en una PC de la red local (o un VPS)
/// para que varios clientes desktop/web compartan los mismos datos.
/// Bindea a 0.0.0.0 para ser alcanzable desde otras maquinas de la LAN.
#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .layer(CorsLayer::permissive());

    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000")
        .await
        .expect("no se pudo bindear el puerto 3000");

    tracing::info!("backend escuchando en http://0.0.0.0:3000");
    axum::serve(listener, app).await.expect("servidor caido");
}
