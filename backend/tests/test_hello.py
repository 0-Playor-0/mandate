from fastapi import FastAPI
from fastapi.testclient import TestClient

from main import Frontend, app


def test_hello():
    r = TestClient(app).get("/api/hello")
    assert r.status_code == 200
    assert r.json()["app"] == "mandate"


def test_index_is_revalidated_but_assets_stay_cacheable(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html></html>")
    (tmp_path / "assets" / "app-1a2b.js").write_text("1")
    site = FastAPI()
    site.mount("/", Frontend(directory=tmp_path, html=True))
    c = TestClient(site)
    r = c.get("/")
    assert r.headers["cache-control"] == "no-cache"
    again = c.get("/", headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304 and again.headers["cache-control"] == "no-cache"
    assert "cache-control" not in c.get("/assets/app-1a2b.js").headers


def test_every_page_path_opens_the_app(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>app</html>")
    (tmp_path / ".env").write_text("SECRET=1")
    site = FastAPI()
    site.mount("/", Frontend(directory=dist, html=True))
    c = TestClient(site)
    for path in ("/", "/index.html", "/nope", "/some/deep/page", "/apiary", "/assets", "/%2e%2e/.env"):
        r = c.get(path)
        assert r.status_code == 200 and r.text == "<html>app</html>", path
        assert r.headers["content-type"].startswith("text/html") and r.headers["cache-control"] == "no-cache", path
    for path in ("/api", "/api/nope", "/assets/old-1a2b.js"):
        assert c.get(path).status_code == 404, path
