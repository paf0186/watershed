"""Calls through C function pointers: who can answer."""

from watershed import pointers


def answers(ix, caller, name):
    """The functions that a call through `name` in `caller` can reach."""
    out = set()
    for site in ix.graph.sites:
        if site[0] == ix.func(caller) and site[1] < 0:
            slot = ix.graph.slots[-1 - site[1]]
            if slot.name == name:
                out |= {ix.graph.funcs[i].name for i in slot.impls}
    return out


def test_a_local_that_is_set_and_then_called(index):
    ix = index({"a.c": """
int one(int x) { return 1; }
int two(int x) { return 2; }
int three(int x) { return 3; }
int f(int op) {
    int (*act)(int);
    switch (op) { case 1: act = &one; break; default: act = two; }
    return (*act)(op);
}
"""})
    assert answers(ix, "f", "act") == {"one", "two"}


def test_a_callback_is_followed_through_arguments_and_a_field(index):
    ix = index({"a.c": """
struct set { set_producer producer; };
int work_a(void *arg) { return 1; }
void prep(struct set *s, set_producer func) { s->producer = func; }
int pump(struct set *s) { return s->producer(s); }
void f(struct set *s) { set_producer use = work_a; prep(s, use); }
"""})
    assert answers(ix, "pump", "producer") == {"work_a"}


def test_a_field_copied_from_another_field(index):
    ix = index({"a.c": """
int ast(int a, int b) { return 0; }
struct cbs c = { .on_block = ast };
void make(struct lock *l, struct cbs *c) { l->blocking = c->on_block; }
int tell(struct lock *l) { return l->blocking(1, 2); }
"""})
    assert answers(ix, "tell", "blocking") == {"ast"}


def test_an_array_reached_through_a_function_that_returns_from_it(index):
    ix = index({"a.c": """
int plain(int x) { return 0; }
int extent(int x) { return 0; }
static policy_t table[] = { [PLAIN] = plain, [EXTENT] = extent };
policy_t pick(int type) { return table[type]; }
int f(int type) { policy_t policy = pick(type); return policy(3); }
int g(int type) { return table[type](3); }
"""})
    assert answers(ix, "f", "policy") == {"plain", "extent"}
    assert answers(ix, "g", "table") == {"plain", "extent"}


def test_only_functions_that_take_as_many_arguments(index):
    ix = index({"a.c": """
int one(int x) { return 1; }
int two(int x, int y) { return 2; }
struct ops a = { .run = one };
struct ops b = { .run = two };
int f(struct ops *o) { return o->run(1); }
"""})
    assert answers(ix, "f", "run") == {"one"}


def test_one_field_name_with_two_numbers_of_arguments(index):
    ix = index({"a.c": """
int one(int x) { return 1; }
int two(int x, int y) { return 2; }
int three(int x, int y, int z) { return 3; }
struct ops a = { .run = one };
struct other b = { .run = two };
struct kernel_ops c = { .run = three };
int f(struct ops *o) { return o->run(1); }
int g(struct other *o) { return o->run(1, 2); }
"""})
    targets = {c: [ix.graph.funcs[i].name for i in ix.graph.slots[-1 - t].impls]
               for c, t, *_ in ix.graph.sites if t < 0}
    assert targets == {ix.func("f"): ["one"], ix.func("g"): ["two"]}
    assert ix.graph.funcs[ix.func("three")].entry == "kernel_ops.run"


def test_a_callback_from_a_macro_can_be_copied(index):
    ix = index({"a.c": """
#define ENTRY(fn) { .act = fn }
int work(void) { return 0; }
struct ops o = ENTRY(work);
int f(void) { int (*cb)(void) = o.act; return cb(); }
"""})
    assert answers(ix, "f", "cb") == {"work"}


def test_a_table_filled_in_by_macros_of_macros(index):
    ix = index({"t.h": """
#define HANDLER_HP(base, opc, fn, hp) \\
[opc - base] = { .name = #opc, .act = fn, .hp = hp }
#define HANDLER(opc, fn) HANDLER_HP(FIRST, opc, fn, NULL)
#define RW_ATTR(name) static struct my_attr attr_##name = \\
	__ATTR(name, 0644, name##_show, name##_store)
""", "a.c": """
#include "t.h"
int ping(struct req *r) { return 0; }
ssize_t size_show(struct kobject *k, char *buf) { return 0; }
ssize_t size_store(struct kobject *k, const char *buf) { return 0; }
static struct handler handlers[] = { HANDLER(OBD_PING, ping), };
RW_ATTR(size);
int serve(struct handler *h, struct req *r) { return h->act(r); }
"""})
    assert answers(ix, "serve", "act") == {"ping"}
    assert ix.graph.funcs[ix.func("size_show")].entry == "my_attr.show"


def test_a_number_is_not_a_function_pointer(index):
    ix = index({"a.c": """
int size(void) { return 0; }
void f(size_t size) { use(size); }
"""})
    assert not [s for s in ix.graph.sites if s[0] == ix.func("f") and s[1] == ix.func("size")]


def test_arguments_split_at_the_outer_commas():
    text = "M(a, f(b, c), {d, e})"
    assert pointers.arguments(text, 1) == ["a", "f(b, c)", "{d, e}"]
    assert pointers.arguments("M(a", 1) == []
