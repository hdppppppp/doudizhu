package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func must(t *testing.T, l *lobby, player, action, key string) roomView {
	t.Helper()
	view, err := l.command(player, action, key)
	if err != "" {
		t.Fatalf("%s: %s", action, err)
	}
	return view
}

func TestFriendRoom(t *testing.T) {
	l := newLobby()
	l.drawCode = func() string { return "000721" }
	owner, friend := l.guest(), l.guest()
	id := must(t, l, owner, "create", "").ID
	if v := must(t, l, friend, "preview", "000721"); v.ID != id || v.MySeat != nil {
		t.Fatal("unexpected preview", v)
	}
	must(t, l, friend, "join", id)
	must(t, l, friend, "ready", id)
	if must(t, l, owner, "add-bot", id).CanStart {
		t.Fatal("lineup changes should clear human readiness")
	}
	must(t, l, friend, "ready", id)
	v := must(t, l, friend, "join", id)
	if !v.CanStart || *v.MySeat != 1 || !v.Seats[2].Computer || len(v.Seats) != 3 {
		t.Fatal("retried join must keep the seat", v)
	}
	if must(t, l, owner, "remove-bot", id).Seats[1].Ready {
		t.Fatal("friend must confirm a new lineup")
	}
}

func TestSoloAndThreeHumans(t *testing.T) {
	l := newLobby()
	a, b, c := l.guest(), l.guest(), l.guest()
	id := must(t, l, a, "create", "").ID
	must(t, l, a, "add-bot", id)
	if !must(t, l, a, "add-bot", id).CanStart {
		t.Fatal("two computers should be ready immediately")
	}
	for range 2 {
		must(t, l, a, "remove-bot", id)
	}
	must(t, l, b, "join", id)
	must(t, l, c, "join", id)
	if must(t, l, b, "ready", id).CanStart || !must(t, l, c, "ready", id).CanStart {
		t.Fatal("both guests must be ready")
	}
	if must(t, l, b, "unready", id).CanStart {
		t.Fatal("guest should be able to cancel")
	}
}

func TestAtomicLastSeat(t *testing.T) {
	for range 100 {
		l := newLobby()
		a, b, c := l.guest(), l.guest(), l.guest()
		id := must(t, l, a, "create", "").ID
		must(t, l, b, "join", id)
		gate, results := make(chan struct{}), make(chan string, 2)
		try := func(player, action string) {
			<-gate
			_, err := l.command(player, action, id)
			results <- err
		}
		go try(a, "add-bot")
		go try(c, "join")
		close(gate)
		if first, second := <-results, <-results; first+second != "ROOM_FULL" {
			t.Fatal("expected one success, one rejection", first, second)
		}
		if len(must(t, l, b, "join", id).Seats) != 3 {
			t.Fatal("wrong occupancy")
		}
	}
}

func TestOwnerTransferAndRoomCodeReuse(t *testing.T) {
	l := newLobby()
	l.drawCode = func() string { return "012345" }
	a, b := l.guest(), l.guest()
	id := must(t, l, a, "create", "").ID
	must(t, l, a, "add-bot", id)
	must(t, l, b, "join", id)
	must(t, l, a, "leave", id)
	if *must(t, l, b, "add-bot", id).MySeat != 0 {
		t.Fatal("host did not transfer")
	}
	must(t, l, b, "leave", id)
	if room := must(t, l, a, "create", ""); room.ID == id || room.Code != "012345" {
		t.Fatal("must not reuse room IDs")
	}
	if _, code := l.command(b, "join", id); code != "ROOM_NOT_FOUND" {
		t.Fatal("old preview cannot join a new room", code)
	}
}

func TestHTTPIdentityAndPrivileges(t *testing.T) {
	l := newLobby()
	handler := api(l)
	call := func(url, token string, want int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, url, nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != want || res.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s returned %d", url, res.Code)
		}
		return res.Body.String()
	}
	call("/v1/rooms", "", 401)
	owner, friend := l.guest(), l.guest()
	var room roomView
	if err := json.Unmarshal([]byte(call("/v1/rooms", owner, 200)), &room); err != nil {
		t.Fatal(err)
	}
	path := "/v1/rooms/" + room.ID
	body := call(path+"/join", friend, 200)
	for _, secret := range []string{owner, friend, "token"} {
		if strings.Contains(body, secret) {
			t.Fatal("room view contains a private field")
		}
	}
	call(path+"/add-bot", friend, 403)
	call(path+"/remove-bot", friend, 403)
	call(path+"/ready", l.guest(), 403)
	call("/v1/rooms/missing/join", friend, 404)
}
