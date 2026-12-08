"""Local API for Vite. Production runs app:application under Gunicorn."""

from wsgiref.simple_server import make_server

from .app import application

if __name__ == "__main__":
    with make_server("127.0.0.1", 8765, application) as httpd:
        print("RI leaderboard API on http://127.0.0.1:8765", flush=True)
        httpd.serve_forever()
