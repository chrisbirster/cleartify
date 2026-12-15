package leads

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

type Brief struct {
	Headline string   `json:"headline"`
	Actions  []string `json:"actions"`
	AI       string   `json:"ai,omitempty"`
	Source   string   `json:"source"`
}

// Advisor is offline unless a local Ollama model is explicitly selected.
type Advisor struct {
	Model  string
	Client *http.Client
}

var checks = []struct{ status, summary, investigation string }{
	{"unavailable", "Inconclusive checks (%d). Retry the HubSpot lookup.", "Check HubSpot access and rate limits before interpreting any gaps."},
	{"missing", "Unconfirmed references (%d). Check the form feed and field mapping.", "Compare the original submission reference with the contact history. A later submission can replace that reference."},
	{"unassigned", "Unassigned contacts (%d). Check the owner queue.", "Start with the oldest unassigned contact and check the fallback owner rule."},
	{"misrouted", "Owner mismatches (%d). Review routing rules.", "Compare the expected owner with the assignment history before proposing a change."},
	{"ambiguous", "Multiple matches (%d). Inspect each matching contact.", "Check whether a submission reference was reused across contacts before merging any records."},
}

// Summarize keeps the evidence authoritative. The optional model can only
// prioritize an investigation supported by the counts, never supply copy or act.
func (a Advisor) Summarize(ctx context.Context, counts map[string]int) Brief {
	b := Brief{Source: "rules", Headline: "No submissions recorded.", Actions: []string{}}
	if counts["total"] == 0 {
		return b
	}
	b.Headline = fmt.Sprintf("Verified handoffs for %d of %d submissions.", counts["verified"], counts["total"])
	choices := make([]string, 0, len(checks))
	for _, c := range checks {
		if n := counts[c.status]; n > 0 {
			b.Actions = append(b.Actions, fmt.Sprintf(c.summary, n))
			choices = append(choices, c.status)
		}
	}
	if n := counts["pending"]; n > 0 {
		b.Actions = append(b.Actions, fmt.Sprintf("Pending checks (%d). Allow time for the CRM to sync.", n))
	}
	if len(choices) != 0 && localModel.MatchString(a.Model) && !strings.Contains(strings.ToLower(a.Model), "cloud") {
		priority := a.prioritize(ctx, choices, counts)
		for _, c := range checks {
			if c.status == priority && counts[c.status] > 0 {
				b.Source, b.AI = "rules+ollama", c.investigation
			}
		}
	}
	return b
}

var localModel = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}(:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63})?$`)

func (a Advisor) prioritize(ctx context.Context, choices []string, counts map[string]int) string {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if a.Client != nil {
		client.Transport = a.Client.Transport
	}
	// A local Ollama daemon can also host cloud aliases. Check metadata
	// before sending even aggregate counts. Run Ollama with OLLAMA_NO_CLOUD=1.
	var info struct {
		RemoteHost  string `json:"remote_host"`
		RemoteModel string `json:"remote_model"`
		Details     struct{ Format string }
	}
	if !ollamaPost(ctx, &client, "show", map[string]string{"model": a.Model}, &info, 256<<10) ||
		info.RemoteHost != "" || info.RemoteModel != "" || info.Details.Format != "gguf" {
		return ""
	}
	exceptions := make(map[string]int, len(choices))
	for _, key := range choices {
		exceptions[key] = counts[key]
	}
	data, _ := json.Marshal(exceptions)
	request := map[string]any{
		"model": a.Model, "stream": false, "think": false,
		"options": map[string]int{"temperature": 0, "num_predict": 48},
		"messages": []map[string]string{{
			"role": "user", "content": "Choose one HubSpot handoff problem to investigate first, balancing scale and urgency. Missing references are unconfirmed, unavailable checks are inconclusive. Return the chosen key as priority. Counts " + string(data),
		}},
		"format": map[string]any{
			"type": "object", "required": []string{"priority"},
			"properties": map[string]any{"priority": map[string]any{"type": "string", "enum": choices}},
		},
	}
	var reply struct {
		Done    bool
		Message struct{ Content string }
	}
	var result struct{ Priority string }
	if !ollamaPost(ctx, &client, "chat", request, &reply, 8192) || !reply.Done ||
		json.Unmarshal([]byte(reply.Message.Content), &result) != nil {
		return ""
	}
	return result.Priority
}

func ollamaPost(ctx context.Context, client *http.Client, method string, payload, dst any, limit int64) bool {
	data, err := json.Marshal(payload)
	if err != nil {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://127.0.0.1:11434/api/"+method, bytes.NewReader(data))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	return err == nil && int64(len(body)) <= limit && json.Unmarshal(body, dst) == nil
}
