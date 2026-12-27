package main

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"sync"
)

// Only these projections are serialized. Session tokens never appear in a room.
type seatView struct {
	Index    int  `json:"index"`
	Computer bool `json:"computer"`
	Ready    bool `json:"ready"`
}

type roomView struct {
	ID       string     `json:"roomId"`
	Code     string     `json:"code"`
	Seats    []seatView `json:"seats"`
	MySeat   *int       `json:"mySeat"`
	CanStart bool       `json:"canStart"`
}

type member struct {
	player string // Empty for a computer.
	ready  bool
}

type room struct {
	id, code string
	seats    []member // Seat 0 is always the human owner.
}

func (r *room) view(player string) roomView {
	v := roomView{ID: r.id, Code: r.code, CanStart: len(r.seats) == 3}
	for i, m := range r.seats {
		v.Seats = append(v.Seats, seatView{i, m.player == "", m.ready})
		if m.player == player {
			v.MySeat = &i
		}
		v.CanStart = v.CanStart && m.ready
	}
	return v
}

func (r *room) resetReady() {
	for i, m := range r.seats {
		r.seats[i].ready = i == 0 || m.player == ""
	}
}

// This prototype has a single writer at a time. No network I/O runs under mu.
type lobby struct {
	mu       sync.Mutex
	sessions map[string]bool
	active   map[string]*room
	byID     map[string]*room
	byCode   map[string]*room
	drawCode func() string
}

func newLobby() *lobby {
	return &lobby{
		sessions: make(map[string]bool),
		active:   make(map[string]*room),
		byID:     make(map[string]*room),
		byCode:   make(map[string]*room),
		drawCode: func() string {
			n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
			if err != nil {
				panic(err)
			}
			return fmt.Sprintf("%06d", n.Int64())
		},
	}
}

func (l *lobby) guest() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.sessions) >= 10_000 {
		return ""
	}
	token := rand.Text()
	l.sessions[token] = true
	return token
}

func (l *lobby) create(player string) (roomView, string) {
	if r := l.active[player]; r != nil {
		if r.seats[0].player != player {
			return roomView{}, "ALREADY_SEATED"
		}
		return r.view(player), ""
	}
	for range 32 {
		code := l.drawCode()
		if l.byCode[code] != nil {
			continue
		}
		r := &room{id: rand.Text(), code: code, seats: []member{{player, true}}}
		l.byID[r.id], l.byCode[code], l.active[player] = r, r, r
		return r.view(player), ""
	}
	return roomView{}, "DEMO_FULL"
}

// A code is for preview only. A delayed join must reference the original room ID.
func (l *lobby) command(player, action, key string) (roomView, string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.sessions[player] {
		return roomView{}, "LOGIN_REQUIRED"
	}
	switch action {
	case "create":
		return l.create(player)
	case "preview":
		if r := l.byCode[key]; r != nil {
			return r.view(player), ""
		}
		return roomView{}, "ROOM_NOT_FOUND"
	}
	r := l.byID[key]
	if r == nil {
		return roomView{}, "ROOM_NOT_FOUND"
	}
	switch action {
	case "join":
		if l.active[player] == r {
			return r.view(player), ""
		}
		if l.active[player] != nil {
			return roomView{}, "ALREADY_SEATED"
		}
		if len(r.seats) == 3 {
			return roomView{}, "ROOM_FULL"
		}
		r.seats = append(r.seats, member{player: player})
		l.active[player] = r
		r.resetReady()
	case "add-bot", "remove-bot":
		if player != r.seats[0].player {
			return roomView{}, "OWNER_ONLY"
		}
		if action == "add-bot" {
			if len(r.seats) == 3 {
				return roomView{}, "ROOM_FULL"
			}
			r.seats = append(r.seats, member{})
		} else {
			i := len(r.seats) - 1
			for i > 0 && r.seats[i].player != "" {
				i--
			}
			if i == 0 {
				return roomView{}, "NO_BOT"
			}
			r.seats = append(r.seats[:i], r.seats[i+1:]...)
		}
		r.resetReady()
	case "ready", "unready", "leave":
		if l.active[player] != r {
			return roomView{}, "NOT_SEATED"
		}
		i := *r.view(player).MySeat
		if action == "leave" {
			delete(l.active, player)
			r.seats = append(r.seats[:i], r.seats[i+1:]...)
			next := 0
			for next < len(r.seats) && r.seats[next].player == "" {
				next++
			}
			if next == len(r.seats) {
				delete(l.byCode, r.code)
				delete(l.byID, r.id)
				r.seats = nil
			} else {
				r.seats[0], r.seats[next] = r.seats[next], r.seats[0]
				r.resetReady()
			}
		} else if i != 0 {
			r.seats[i].ready = action == "ready"
		}
	default:
		return roomView{}, "UNKNOWN_ACTION"
	}
	return r.view(player), ""
}
