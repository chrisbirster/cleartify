// Package business owns the immutable tenant and application registry.
// Operators provision the pilot from configuration, outside the public UI.
package business

import (
	"crypto/sha256"
	"errors"
	"regexp"
)

type Member struct {
	Role   string `json:"role"`
	KeyEnv string `json:"key_env"`
}
type Workspace struct {
	Organization string   `json:"organization"`
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Apps         []string `json:"apps"`
	Members      []Member `json:"members"`
}

func (w Workspace) Scope() string { return w.Organization + "/" + w.ID }

type Principal struct {
	Scope, Role, Source string
}
type Registry struct {
	workspaces map[string]Workspace
	grants     map[[32]byte]Principal
}

var (
	slug    = regexp.MustCompile("^[a-z0-9][a-z0-9-]{0,62}$")
	key     = regexp.MustCompile("^[a-zA-Z0-9_-]{32,128}$")
	envName = regexp.MustCompile("^LEADS_[A-Z0-9_]+$")
)

func Secret(getenv func(string) string, name string) string {
	if !envName.MatchString(name) {
		return ""
	}
	return getenv(name)
}

// Access is bound to exactly one workspace. A machine key is additionally
// scoped to one source and can never read reports.
func (r *Registry) grant(value string, p Principal) error {
	digest := sha256.Sum256([]byte(value))
	if _, exists := r.grants[digest]; exists || !key.MatchString(value) {
		return errors.New("missing, invalid or reused business key")
	}
	r.grants[digest] = p
	return nil
}
func (r *Registry) Register(w Workspace, getenv func(string) string) error {
	if r.workspaces == nil {
		r.workspaces = make(map[string]Workspace)
		r.grants = make(map[[32]byte]Principal)
	}
	scope := w.Scope()
	if _, exists := r.workspaces[scope]; exists || !slug.MatchString(w.Organization) || !slug.MatchString(w.ID) || len(w.Name) < 1 || len(w.Name) > 80 || len(w.Members) == 0 {
		return errors.New("invalid or duplicate business workspace")
	}
	enabled := map[string]bool{}
	for _, app := range w.Apps {
		if enabled[app] || (app != "Forms" && app != "Leads" && app != "Clear") {
			return errors.New("duplicate or unknown application")
		}
		enabled[app] = true
	}
	if !enabled["Forms"] || !enabled["Leads"] {
		return errors.New("lead monitoring requires Forms and Leads")
	}
	for _, m := range w.Members {
		if m.Role != "operator" && m.Role != "viewer" {
			return errors.New("unknown workspace role")
		}
		if err := r.grant(Secret(getenv, m.KeyEnv), Principal{Scope: scope, Role: m.Role}); err != nil {
			return err
		}
	}
	r.workspaces[scope] = w
	return nil
}
func (r *Registry) AddSource(scope, source, token string) error {
	if _, ok := r.workspaces[scope]; !ok || source == "" {
		return errors.New("invalid source")
	}
	return r.grant(token, Principal{Scope: scope, Role: "intake", Source: source})
}
func (r *Registry) Resolve(token string) (Principal, bool) {
	p, ok := r.grants[sha256.Sum256([]byte(token))]
	return p, ok
}
