package leads

import (
	"database/sql"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/chrisbirster/cleartify/internal/business"
)

func send(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

type endpoint func(http.ResponseWriter, *http.Request, *workspace, business.Principal)

func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	bind := func(pattern, role string, handle endpoint) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			token, prefix := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			p, ok := s.registry.Resolve(token)
			if !prefix || !ok || len(r.Header.Values("Authorization")) != 1 {
				send(w, 401, "unauthorized")
				return
			}
			if p.Role != role && !(role == "viewer" && p.Role == "operator") {
				send(w, 403, "forbidden")
				return
			}
			if r.Method == http.MethodPost {
				if typ, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || typ != "application/json" {
					send(w, 415, "expected_json")
					return
				}
				r.Body = http.MaxBytesReader(w, r.Body, 2048)
			}
			handle(w, r, s.workspaces[p.Scope], p)
		})
	}
	bind("POST /api/leads/intake", "intake", s.intake)
	bind("POST /api/leads/recheck", "operator", s.recheck)
	bind("GET /api/leads/report", "viewer", s.readReport)
	return mux
}

func (s *Service) intake(out http.ResponseWriter, r *http.Request, w *workspace, p business.Principal) {
	var in submission
	if decode(r.Body, &in) != nil {
		send(out, 400, "invalid_receipt")
		return
	}
	for _, f := range w.Forms {
		if f.Site+"/"+f.FormID != p.Source {
			continue
		}
		created, err := s.record(r.Context(), p.Scope, f, in)
		switch {
		case errors.Is(err, errInvalid):
			send(out, 400, "invalid_receipt")
		case errors.Is(err, errConflict):
			send(out, 409, "reference_conflict")
		case err != nil:
			send(out, 503, "storage_unavailable")
		case created:
			send(out, 201, "accepted")
		default:
			send(out, 200, "already_recorded")
		}
		return
	}
	send(out, 403, "source_unavailable")
}

func (s *Service) recheck(out http.ResponseWriter, r *http.Request, w *workspace, _ business.Principal) {
	var in struct {
		Reference string `json:"reference"`
	}
	if decode(r.Body, &in) != nil || !referencePattern.MatchString(in.Reference) {
		send(out, 400, "invalid_reference")
		return
	}
	err := s.check(r.Context(), w, in.Reference, false)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		send(out, 404, "not_found")
	case errors.Is(err, errBusy):
		out.Header().Set("Retry-After", "60")
		send(out, 429, "busy")
	case err != nil:
		send(out, 503, "storage_unavailable")
	default:
		send(out, 200, "checked")
	}
}

func (s *Service) readReport(out http.ResponseWriter, r *http.Request, w *workspace, p business.Principal) {
	date := r.URL.Query().Get("date")
	if date == "" {
		date = s.now().UTC().Format(time.DateOnly)
	}
	day, err := time.Parse(time.DateOnly, date)
	if err != nil {
		send(out, 400, "invalid_date")
		return
	}
	page := 1
	if raw := r.URL.Query().Get("page"); raw != "" {
		page, err = strconv.Atoi(raw)
		if err != nil || page < 1 || page > 100000 {
			send(out, 400, "invalid_page")
			return
		}
	}
	data, err := s.report(r.Context(), w, p.Role, day, page)
	if err != nil {
		send(out, 503, "storage_unavailable")
		return
	}
	send(out, 200, data)
}
