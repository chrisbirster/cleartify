package leads

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"time"
)

// HubSpot reads contact assignment using the agency's existing form-to-CRM
// mapping. Use a token scoped to crm.objects.contacts.read on one portal.
type HubSpot struct {
	Token  string       `json:"-"`
	Client *http.Client `json:"-"`
}

var (
	ErrHubSpotConfig      = errors.New("hubspot: check credentials, permissions and submission field")
	ErrHubSpotUnavailable = errors.New("hubspot: search unavailable")
	ErrHubSpotRateLimited = errors.New("hubspot: search rate limited")
	ErrHubSpotResponse    = errors.New("hubspot: inconsistent search response")
)

const (
	hubSpotSearchURL = "https://api.hubapi.com/crm/objects/2026-09/contacts/search"
	hubSpotBodyLimit = 64 << 10
)

var (
	hubSpotID     = regexp.MustCompile(`^[1-9][0-9]{0,31}$`)
	hubSpotBearer = regexp.MustCompile(`^[A-Za-z0-9._~+/-]+=*$`)
)

// Lookup issues one read-only request without following redirects or retrying.
// The caller controls the grace period and per-portal rate limit. A search miss
// may reflect delayed indexing or a repeat inquiry overwriting a contact field.
func (h HubSpot) Lookup(ctx context.Context, reference string) (Match, error) {
	if !hubSpotBearer.MatchString(h.Token) || !referencePattern.MatchString(reference) {
		return Match{}, ErrHubSpotConfig
	}
	filter := map[string]string{"propertyName": "cleartify_submission_id", "operator": "EQ", "value": reference}
	body, err := json.Marshal(map[string]any{
		"filterGroups": []map[string]any{{"filters": []any{filter}}},
		"properties":   []string{"cleartify_submission_id", "hubspot_owner_id"},
		"limit":        2, // distinguish a unique match from duplicate contacts
	})
	if err != nil {
		return Match{}, ErrHubSpotConfig
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, hubSpotSearchURL, bytes.NewReader(body))
	if err != nil {
		return Match{}, ErrHubSpotConfig
	}
	req.Header.Set("Authorization", "Bearer "+h.Token)
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if h.Client != nil {
		client.Transport, client.Timeout = h.Client.Transport, h.Client.Timeout
	}
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return Match{}, ctx.Err()
		}
		// Transport and provider errors can contain credentials or lead data.
		return Match{}, ErrHubSpotUnavailable
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusTooManyRequests:
		return Match{}, ErrHubSpotRateLimited
	case http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden:
		return Match{}, ErrHubSpotConfig
	default:
		return Match{}, ErrHubSpotUnavailable
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, hubSpotBodyLimit+1))
	if err != nil || len(data) > hubSpotBodyLimit {
		return Match{}, ErrHubSpotResponse
	}
	return parseHubSpotMatch(data, reference)
}

func parseHubSpotMatch(data []byte, reference string) (Match, error) {
	var page struct {
		Total   *int `json:"total"`
		Results []struct {
			ID         string            `json:"id"`
			Archived   bool              `json:"archived"`
			Properties map[string]string `json:"properties"`
		} `json:"results"`
	}
	if json.Unmarshal(data, &page) != nil || page.Total == nil || page.Results == nil || len(page.Results) != min(*page.Total, 2) {
		return Match{}, ErrHubSpotResponse
	}
	for i, c := range page.Results {
		// HubSpot string EQ filters are case-insensitive. Confirm the exact ID.
		if c.Archived || !hubSpotID.MatchString(c.ID) || c.Properties["cleartify_submission_id"] != reference ||
			(i > 0 && c.ID == page.Results[0].ID) {
			return Match{}, ErrHubSpotResponse
		}
	}
	if *page.Total != 1 {
		return Match{Count: *page.Total}, nil
	}
	c := page.Results[0]
	// A defined, unassigned property is null or blank. An omitted property
	// means there is insufficient evidence to flag an assignment problem.
	owner, present := c.Properties["hubspot_owner_id"]
	if !present || (owner != "" && !hubSpotID.MatchString(owner)) {
		return Match{}, ErrHubSpotResponse
	}
	return Match{Count: 1, ContactID: c.ID, OwnerID: owner}, nil
}
