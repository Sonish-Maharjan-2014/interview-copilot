"""Interview Copilot API: wires routers together and serves the built React frontend."""

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from . import config
from .routes import answers, documents, meta, transcription

app = FastAPI(title="Interview Copilot")

for module in (meta, transcription, answers, documents):
    app.include_router(module.router)


if (config.FRONTEND_DIST / "index.html").exists():
    app.mount("/assets", StaticFiles(directory=config.FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        file = (config.FRONTEND_DIST / path).resolve()
        if path and file.is_file() and file.is_relative_to(config.FRONTEND_DIST.resolve()):
            return FileResponse(file)
        return FileResponse(config.FRONTEND_DIST / "index.html")

else:

    @app.get("/", include_in_schema=False)
    def frontend_missing() -> HTMLResponse:
        return HTMLResponse(
            "<h2>Frontend not built</h2><p>Run <code>cd frontend && npm install && npm run build</code>, "
            "or use <code>npm run dev</code> and open http://localhost:5173.</p>",
            status_code=503,
        )
