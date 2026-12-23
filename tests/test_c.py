import re

from watershed.config import Message
from watershed.model import (
    CLEANUP,
    COND,
    DIRECT,
    ERROR,
    EXTERNAL,
    INDIRECT,
    INFERRED,
    LOOP,
    MESSAGE,
)

FLOW = """
static int step(int x) { return x; }
static void undo(void) { }
static void each(void) { }
static void warn(void) { }
int work(struct list *l)
{
	int rc = step(1);
	if (rc) {
		warn();
		GOTO(out, rc);
	}
	list_for_each_entry(p, l, link) {
		each();
	}
	if (rc > 2)
		kmalloc(4);
out:
	undo();
	return rc;
}
"""


def test_where_a_call_sits(index):
    calls = index({"a.c": FLOW}).calls("work")
    assert calls["step"] == (DIRECT, 0)
    assert calls["warn"] == (DIRECT, COND | ERROR)
    assert calls["each"] == (DIRECT, LOOP)
    assert calls["undo"] == (DIRECT, CLEANUP)
    assert calls["kmalloc"] == (EXTERNAL, COND)


def test_the_test_of_an_if_always_runs(index):
    ix = index({"a.c": "int ok(void){return 1;} int f(void){ if (ok()) return 1; return 0; }"})
    assert ix.calls("f")["ok"] == (DIRECT, 0)


def test_calls_through_a_table_reach_every_implementation(index):
    ix = index({
        "ops.h": "static inline int dt_write(struct o *o) { return o->ops->do_write(o); }",
        "one/one.c": "static int one_write(struct o *o){return 1;}\n"
                     "const struct dt_ops one = { .do_write = one_write };",
        "two/two.c": "static int two_write(struct o *o){return 2;}\n"
                     "void set(struct dt_ops *x){ x->do_write = two_write; }",
    })
    assert ix.calls("dt_write") == {"do_write": (INDIRECT, 0)}
    assert sorted(ix.slot("do_write")) == ["one_write", "two_write"]


def test_a_table_nobody_here_calls_is_a_way_in(index):
    ix = index({"f.c": "static int my_open(void){return 0;}\n"
                       "const struct file_operations f = { .open = my_open };"})
    assert ix.graph.funcs[ix.func("my_open")].entry == "file_operations.open"


def test_static_functions_stay_in_their_file(index):
    ix = index({"a/a.c": "static int help(void){return 1;} int a(void){return help();}",
                "b/b.c": "static int help(void){return 2;} int b(void){return help();}",
                "c/c.c": "int c(void){return help();}"})
    target = {s[0]: s[1] for s in ix.graph.sites}
    assert ix.path(target[ix.func("a")]) == "a/a.c"
    assert ix.path(target[ix.func("b")]) == "b/b.c"
    assert ix.calls("c") == {"help": (EXTERNAL, 0)}


def test_the_nearest_of_two_public_functions_is_a_guess(index):
    ix = index({"x/one/a.c": "int same(void){return 1;}", "y/b.c": "int same(void){return 2;}",
                "x/two/c.c": "int f(void){return same();}"})
    assert ix.calls("f")["same"][0] == INFERRED
    target = next(s[1] for s in ix.graph.sites if s[0] == ix.func("f"))
    assert ix.path(target) == "x/one/a.c"


def test_ifdef_variants_are_one_function(index):
    ix = index({"a.c": "#ifdef X\nint f(void)\n{\n\treturn g();\n}\n#else\nint f(void){}\n"
                       "#endif\nint g(void){return 0;}"})
    assert ix.graph.funcs[ix.func("f")].end == 5


def test_the_shorter_variant_leaves_no_calls_behind(index):
    ix = index({"a.c": "int old(void){return 0;}\nint new(void){return 0;}\n#ifdef X\n"
                       "int f(void){ return old(); }\n#else\nint f(void)\n{\n"
                       "\treturn new();\n}\n#endif\n"})
    assert set(ix.calls("f")) == {"new"}


def test_every_call_is_kept_in_the_order_it_is_written(index):
    ix = index({"a.c": "int a(void){return 0;}\nint b(void){return 0;}\n"
                       "void f(void){ b(); a(); b(); }\n"})
    names = [ix.graph.funcs[t].name for c, t, *_ in ix.graph.sites if c == ix.func("f")]
    assert names == ["b", "a", "b"]


def test_messages_link_the_sender_to_the_handler(index):
    rpc = Message("RPC", re.compile("OST_[A-Z]+"), ["osc/*"], re.compile(r"TGT_\w+"),
                  ["callback"])
    ix = index({
        "osc/osc.c": "int osc_read(void){ return pack(req, OST_READ); }\n"
                     "int osc_name(int op){ switch(op){ case OST_READ: return 1; } }\n"
                     "int osc_late(int op){ if (op == OST_READ) return 1; return 0; }",
        "ofd/ofd.c": "static int ofd_read(void){return 0;}\n"
                     "struct h t[] = { TGT_HDL(FLAG | OTHER, OST_READ, ofd_read), };",
        "ldlm/l.c": "int callback(int op){ switch(op){ case OST_CANCEL: break; } return 0; }",
        "osc/c.c": "int send(void){ return pack(OST_CANCEL); }",
    }, rpc)
    assert ix.calls("osc_read")["OST_READ"] == (MESSAGE, 0)
    assert ix.slot("OST_READ") == ["ofd_read"]
    assert "OST_READ" not in ix.calls("osc_name")
    assert "OST_READ" not in ix.calls("osc_late"), "it looks at one that came in"
    assert ix.slot("OST_CANCEL") == ["callback"]
    assert ix.graph.funcs[ix.func("ofd_read")].entry == "RPC OST_READ"


def test_macros_are_kept_only_when_they_lead_somewhere(index):
    ix = index({"a.c": "#define CALLS(x) real(x)\n#define PLAIN(x) ((x) + 1)\n"
                       "int real(int x){return x;}\n"
                       "int f(void){ return CALLS(1) + PLAIN(2); }"})
    names = {f.name for f in ix.graph.funcs}
    assert "CALLS" in names and "PLAIN" not in names


def test_line_counts(index):
    facts = index({"a.c": "/* one\n * two\n */\nint x; /* tail */\n\nint y;\n"}).facts[0]
    assert (facts.lines, facts.comment, facts.code) == (6, 3, 2)
