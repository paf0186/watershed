from watershed.model import CLEANUP, COND, DIRECT, ERROR, EXTERNAL, INFERRED, LOOP, REFERENCE


def test_imports_find_functions_in_other_files(index):
    ix = index({
        "pkg/__init__.py": "from .util import helper\n",
        "pkg/util.py": "def helper(): pass\ndef other(): pass\n",
        "pkg/main.py": "from .util import helper as h\nfrom . import util\nimport pkg.util\n"
                       "from pkg import helper\nimport subprocess\n"
                       "def run():\n    h()\n    util.other()\n    subprocess.run([])\n",
        "far/tool/tool/cli.py": "from tool.core import go\ndef cli(): go()\n",
        "far/tool/tool/core.py": "def go(): pass\n",
    })
    assert ix.calls("run") == {"helper": (DIRECT, 0), "other": (DIRECT, 0),
                               "subprocess.run": (EXTERNAL, 0)}
    assert ix.calls("cli") == {"go": (DIRECT, 0)}


def test_methods_follow_self_types_and_bases(index):
    ix = index({
        "base.py": "class Base:\n    def shared(self): pass\n",
        "app.py": """
from base import Base
class Disk:
    def __init__(self): pass
    def spin(self): pass
class Machine(Base):
    def __init__(self):
        super().__init__()
        self.disk = Disk()
    def go(self):
        self.shared()
        self.disk.spin()
def use(m: Machine):
    m.go()
    Disk().spin()
""",
    })
    assert ix.calls("Machine.go") == {"Base.shared": (DIRECT, 0), "Disk.spin": (DIRECT, 0)}
    assert ix.calls("use") == {"Machine.go": (DIRECT, 0), "Disk.__init__": (DIRECT, 0),
                               "Disk.spin": (DIRECT, 0)}


def test_an_unknown_receiver_is_a_marked_guess_and_common_names_are_not_guessed(index):
    ix = index({"a.py": "class A:\n    def recalibrate(self): pass\n    def get(self): pass\n"
                        "def f(thing):\n    thing.recalibrate()\n    thing.get()\n"})
    assert ix.calls("f") == {"A.recalibrate": (INFERRED, 0)}


def test_flow(index):
    ix = index({"a.py": """
def a(): pass
def b(): pass
def c(): pass
def d(): pass
def f(xs):
    for x in xs:
        a()
    try:
        b() if xs else None
    except ValueError:
        c()
    finally:
        d()
"""})
    assert ix.calls("f") == {"a": (DIRECT, LOOP), "b": (DIRECT, COND),
                             "c": (DIRECT, COND | ERROR), "d": (DIRECT, CLEANUP)}


def test_ways_in(index):
    ix = index({"cli.py": """
import threading
def cmd_go(args): pass
def tick(): pass
def main():
    p.set_defaults(func=cmd_go)
    threading.Thread(target=tick).start()
if __name__ == "__main__":
    main()
"""})
    funcs = ix.graph.funcs
    assert funcs[ix.func("cmd_go")].entry == "command"
    assert funcs[ix.func("tick")].entry == "started by Thread"
    assert funcs[ix.func("main")].entry == "program start"
    assert ix.calls("main")["cmd_go"] == (REFERENCE, 0)
    assert ix.calls("(top level)") == {"main": (DIRECT, COND)}


def test_nested_functions(index):
    ix = index({"a.py": "def outer():\n    def inner(): pass\n    inner()\n"})
    assert ix.calls("outer") == {"outer.inner": (DIRECT, 0)}


def test_an_attribute_has_the_type_of_the_parameter_it_was_set_from(index):
    ix = index({"a.py": """
class Ops:
    def start(self): pass
class Client:
    def start(self): pass
class Queue:
    def __init__(self, ops: Ops, client: Client | None = None):
        self.ops = ops
        self.client = client or Client()
    def launch(self):
        self.ops.start()
    def ask(self):
        self.client.start()
"""})
    assert ix.calls("Queue.launch") == {"Ops.start": (0, 0)}
    assert ix.calls("Queue.ask") == {"Client.start": (0, 0)}
