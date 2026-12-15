package leads

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

const hubSpotTestRef = "ef37aabe-081b-4783-a528-ecff01aa0b93"

type hubSpotTransport func(*http.Request) (*http.Response, error)

func (f hubSpotTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestHubSpotLookup(t *testing.T) {
	const assigned = `{"id":"123","properties":{"cleartify_submission_id":"` + hubSpotTestRef + `","hubspot_owner_id":"456"}}`
	const unassigned = `{"id":"321","properties":{"cleartify_submission_id":"` + hubSpotTestRef + `","hubspot_owner_id":null}}`
	one := func(c string) string { return `{"total":1,"results":[` + c + `]}` }
	for _, tt := range []struct {
		name string
		body string
		want Match
		err  error
	}{
		{"missing", `{"total":0,"results":[]}`, Match{}, nil},
		{"assigned", one(assigned), Match{Count: 1, ContactID: "123", OwnerID: "456"}, nil},
		{"unassigned", one(unassigned), Match{Count: 1, ContactID: "321"}, nil},
		{"blank", one(strings.Replace(unassigned, "null", `""`, 1)), Match{Count: 1, ContactID: "321"}, nil},
		{"ambiguous", `{"total":5,"results":[` + assigned + "," + unassigned + `]}`, Match{Count: 5}, nil},
		{"duplicate record", `{"total":2,"results":[` + assigned + "," + assigned + `]}`, Match{}, ErrHubSpotResponse},
		{"missing total", `{"results":[]}`, Match{}, ErrHubSpotResponse},
		{"no list", `{"total":0}`, Match{}, ErrHubSpotResponse},
		{"truncated", `{"total":1,"results":[]}`, Match{}, ErrHubSpotResponse},
		{"extra JSON", one(assigned) + "{}", Match{}, ErrHubSpotResponse},
		{"too large", one(assigned) + strings.Repeat(" ", hubSpotBodyLimit), Match{}, ErrHubSpotResponse},
		{"unknown assignment", one(`{"id":"123","properties":{"cleartify_submission_id":"` + hubSpotTestRef + `"}}`), Match{}, ErrHubSpotResponse},
		{"wrong reference", one(strings.Replace(assigned, hubSpotTestRef, strings.ToUpper(hubSpotTestRef), 1)), Match{}, ErrHubSpotResponse},
		{"bad contact id", one(strings.Replace(assigned, "123", "", 1)), Match{}, ErrHubSpotResponse},
		{"bad owner id", one(strings.Replace(assigned, "456", "unknown", 1)), Match{}, ErrHubSpotResponse},
		{"archived", one(strings.Replace(assigned, `"id"`, `"archived":true,"id"`, 1)), Match{}, ErrHubSpotResponse},
	} {
		t.Run(tt.name, func(t *testing.T) {
			client := &http.Client{Transport: hubSpotTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method != http.MethodPost || r.URL.String() != "https://api.hubapi.com/crm/objects/2026-09/contacts/search" ||
					r.Header.Get("Authorization") != "Bearer test-token" || r.Header.Get("Content-Type") != "application/json" {
					t.Fatal("unexpected request")
				}
				if _, ok := r.Context().Deadline(); !ok {
					t.Fatal("missing deadline")
				}
				const query = `{"filterGroups":[{"filters":[{"propertyName":"cleartify_submission_id","operator":"EQ","value":"` + hubSpotTestRef + `"}]}],"properties":["cleartify_submission_id","hubspot_owner_id"],"limit":2}`
				var got, want any
				if json.NewDecoder(r.Body).Decode(&got) != nil || json.Unmarshal([]byte(query), &want) != nil || !reflect.DeepEqual(got, want) {
					t.Fatal("unexpected search body")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tt.body))}, nil
			})}
			got, err := (HubSpot{Token: "test-token", Client: client}).Lookup(t.Context(), hubSpotTestRef)
			if got != tt.want || err != tt.err {
				t.Fatalf("got %+v / %v, want %+v / %v", got, err, tt.want, tt.err)
			}
		})
	}
}

func TestHubSpotFailureIsNotAMiss(t *testing.T) {
	for _, tt := range []struct {
		status int
		want   error
	}{
		{0, ErrHubSpotUnavailable}, {307, ErrHubSpotUnavailable},
		{400, ErrHubSpotConfig}, {401, ErrHubSpotConfig}, {403, ErrHubSpotConfig},
		{429, ErrHubSpotRateLimited}, {503, ErrHubSpotUnavailable},
	} {
		calls := 0
		client := &http.Client{Transport: hubSpotTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if tt.status == 0 {
				return nil, errors.New("private-transport-detail")
			}
			return &http.Response{StatusCode: tt.status, Header: http.Header{"Location": {"https://example.test/"}},
				Body: io.NopCloser(strings.NewReader("private-response-detail"))}, nil
		})}
		got, err := (HubSpot{Token: "test-token", Client: client}).Lookup(t.Context(), hubSpotTestRef)
		if err != tt.want || got != (Match{}) || calls != 1 {
			t.Fatalf("status %d: unexpected match, error, redirect, or retry: %+v / %v / %d", tt.status, got, err, calls)
		}
	}
}

func TestHubSpotRejectsInvalidInputsAndStopsOnTimeout(t *testing.T) {
	calls := 0
	client := &http.Client{Transport: hubSpotTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		<-r.Context().Done()
		return nil, r.Context().Err()
	})}
	for _, args := range [][2]string{{"", hubSpotTestRef}, {"test\ntoken", hubSpotTestRef}, {"valid", ""}, {"valid", "email@example.test"}} {
		_, err := (HubSpot{Token: args[0], Client: client}).Lookup(t.Context(), args[1])
		if err != ErrHubSpotConfig || calls != 0 {
			t.Fatalf("invalid inputs reached transport or wrong error: %v", err)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Millisecond)
	defer cancel()
	if _, err := (HubSpot{Token: "test", Client: client}).Lookup(ctx, hubSpotTestRef); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
}
