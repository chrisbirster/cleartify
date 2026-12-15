// Command leads-demo runs the built SPA and an isolated synthetic workspace.
// It deliberately ignores production database, CRM and model settings.
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/chrisbirster/cleartify/internal/database"
	"github.com/chrisbirster/cleartify/internal/leads"
)

func run() error {
	ctx := context.Background()
	if _, err := os.Stat("dist/index.html"); err != nil {
		return fmt.Errorf("build the SPA with npm run build first")
	}
	dir, err := os.MkdirTemp("", "cleartify-demo-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	db, err := database.Open(ctx, database.Config{Path: filepath.Join(dir, "demo.db")})
	if err != nil {
		return err
	}
	defer db.Close()
	if err = db.Migrate(ctx); err != nil {
		return err
	}
	monitor, key, err := leads.NewDemo(ctx, db)
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("/api/leads/", monitor.Handler())
	mux.Handle("GET /assets/", http.FileServer(http.Dir("dist")))
	mux.HandleFunc("GET /leads", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "dist/index.html") })
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/leads", 302) })
	fmt.Printf("Synthetic workspace · fixed at 17:00 UTC · recheck simulates repair\nhttp://127.0.0.1:8096/leads\nWorkspace key: %s\n", key)
	server := http.Server{Addr: "127.0.0.1:8096", Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second}
	return server.ListenAndServe()
}
func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
