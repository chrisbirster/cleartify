package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBusinessModuleMountIsOptional(t *testing.T) {
	want := http.NotFoundHandler()
	for _, enabled := range []bool{false, true} {
		var opts Options
		code := 404
		if enabled {
			opts.Leads = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/leads/report" {
					want.ServeHTTP(w, r)
					return
				}
				w.WriteHeader(401)
			})
			code = 401
		}
		out := httptest.NewRecorder()
		New(opts).ServeHTTP(out, httptest.NewRequest("GET", "/api/leads/report", nil))
		if out.Code != code {
			t.Errorf("enabled %t got %d", enabled, out.Code)
		}
	}
}
