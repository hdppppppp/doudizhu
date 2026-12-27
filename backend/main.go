package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func send(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Printf("write response: %v", err)
	}
}

func fail(w http.ResponseWriter, code string) {
	status := http.StatusConflict
	switch code {
	case "LOGIN_REQUIRED":
		status = http.StatusUnauthorized
	case "OWNER_ONLY", "NOT_SEATED":
		status = http.StatusForbidden
	case "ROOM_NOT_FOUND", "UNKNOWN_ACTION":
		status = http.StatusNotFound
	case "DEMO_FULL":
		status = http.StatusServiceUnavailable
	}
	send(w, status, map[string]string{"error": code})
}

func api(l *lobby) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		send(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /v1/guests", func(w http.ResponseWriter, _ *http.Request) {
		token := l.guest()
		if token == "" {
			fail(w, "DEMO_FULL")
			return
		}
		send(w, http.StatusCreated, map[string]string{"token": token})
	})
	handle := func(action string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok {
				fail(w, "LOGIN_REQUIRED")
				return
			}
			view, code := l.command(token, action, r.PathValue("key"))
			if code != "" {
				fail(w, code)
				return
			}
			send(w, http.StatusOK, view)
		}
	}
	mux.HandleFunc("POST /v1/rooms", handle("create"))
	mux.HandleFunc("GET /v1/rooms/{key}", handle("preview"))
	for _, action := range []string{"join", "ready", "unready", "add-bot", "remove-bot", "leave"} {
		mux.HandleFunc("POST /v1/rooms/{key}/"+action, handle(action))
	}
	return mux
}

func main() {
	host, port := os.Getenv("HOST"), os.Getenv("PORT")
	if host == "" {
		host = "127.0.0.1"
	}
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{
		Addr:              net.JoinHostPort(host, port),
		Handler:           api(newLobby()),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       time.Minute,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		log.Printf("Rongxia waiting room: http://%s", srv.Addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		log.Print(err)
	}
}
