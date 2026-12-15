package leads

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

type briefTransport func(*http.Request) (*http.Response, error)

func (f briefTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestBriefRules(t *testing.T) {
	client := &http.Client{Transport: briefTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("unexpected network request")
		return nil, nil
	})}
	counts := map[string]int{"total": 7, "verified": 1, "pending": 1, "missing": 1, "unavailable": 1, "unassigned": 1, "misrouted": 1, "ambiguous": 1}
	for _, model := range []string{"", "qwen:cloud", "alias-Cloud", "https://remote.example"} {
		b := (Advisor{Model: model, Client: client}).Summarize(t.Context(), counts)
		if b.Source != "rules" || b.AI != "" || !strings.Contains(b.Headline, "1 of 7") || len(b.Actions) != 6 ||
			!strings.Contains(b.Actions[0], "Inconclusive") || !strings.Contains(b.Actions[1], "Unconfirmed") {
			t.Fatalf("unexpected evidence: %+v", b)
		}
	}
	a := Advisor{Model: "qwen2.5:3b", Client: client}
	for _, counts := range []map[string]int{nil, {"total": 1, "verified": 1}, {"total": 2, "pending": 2}} {
		b := a.Summarize(t.Context(), counts)
		if b.Headline == "" || b.Actions == nil || len(b.Actions) > 1 || b.Source != "rules" {
			t.Fatalf("unexpected empty or healthy report: %+v", b)
		}
	}
}

func TestBriefLocalPrioritization(t *testing.T) {
	const local = `{"details":{"format":"gguf"}}`
	const answer = `{"done":true,"message":{"content":"{\"priority\":\"missing\"}"}}`
	counts := map[string]int{"total": 5, "unassigned": 2, "missing": 3, "customer@example.test": 9999}
	base := (Advisor{}).Summarize(t.Context(), counts)
	for _, tc := range []struct {
		name, metadata, answer string
		calls                  int
	}{
		{"success", local, answer, 2},
		{"absent category", local, strings.Replace(answer, "missing", "unavailable", 1), 2},
		{"malformed reply", local, "{", 2},
		{"excessive reply", local, answer + strings.Repeat(" ", 8192), 2},
		{"cloud alias", `{"details":{"format":"gguf"},"remote_host":"https://example.test"}`, "", 1},
		{"no model metadata", "{}", "", 1},
		{"redirect", "", "", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: briefTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				body, err := io.ReadAll(r.Body)
				defer r.Body.Close()
				if err != nil || strings.Contains(string(body), "customer") || strings.Contains(string(body), "9999") {
					t.Fatalf("unexpected model input: %s", body)
				}
				_, deadline := r.Context().Deadline()
				if !deadline || r.URL.Host != "127.0.0.1:11434" || r.Method != "POST" {
					t.Fatalf("unexpected request: %v", r.URL)
				}
				reply := tc.metadata
				switch r.URL.Path {
				case "/api/show":
					if calls != 1 || string(body) != `{"model":"qwen2.5:3b"}` {
						t.Fatalf("unexpected metadata request: %s", body)
					}
				case "/api/chat":
					var prompt struct{ Messages []struct{ Content string } }
					if calls != 2 || json.Unmarshal(body, &prompt) != nil || len(prompt.Messages) != 1 ||
						!strings.Contains(prompt.Messages[0].Content, `{"missing":3,"unassigned":2}`) {
						t.Fatalf("unexpected chat request: %s", body)
					}
					reply = tc.answer
				default:
					t.Fatal(r.URL.Path)
				}
				resp := &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(reply))}
				if tc.name == "redirect" {
					resp.StatusCode, resp.Header = 307, http.Header{"Location": {"https://example.test"}}
				}
				return resp, nil
			})}
			b := (Advisor{Model: "qwen2.5:3b", Client: client}).Summarize(t.Context(), counts)
			expected := base
			if tc.name == "success" {
				expected.Source, expected.AI = "rules+ollama", checks[1].investigation
			}
			if calls != tc.calls || !reflect.DeepEqual(b, expected) {
				t.Fatalf("%d calls, got %+v, expected %+v", calls, b, expected)
			}
		})
	}
}

func TestBriefCancelledModelFallsBack(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	client := &http.Client{Transport: briefTransport(func(r *http.Request) (*http.Response, error) {
		cancel()
		return nil, r.Context().Err()
	})}
	counts := map[string]int{"total": 1, "unavailable": 1}
	got := (Advisor{Model: "qwen2.5:3b", Client: client}).Summarize(ctx, counts)
	if !reflect.DeepEqual(got, (Advisor{}).Summarize(ctx, counts)) {
		t.Fatal("model cancellation changed the evidence")
	}
}
