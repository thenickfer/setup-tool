package greeting

import "testing"

func TestGreet(t *testing.T) {
	if got := Greet("world"); got != "Hello, world!" {
		t.Fatalf("Greet() = %q, want %q", got, "Hello, world!")
	}
}
