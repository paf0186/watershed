import numpy as np

from watershed import layout, metrics


def test_calls_run_downhill_one_level_each():
    h = metrics.levels(4, {(0, 1): 1.0, (1, 2): 1.0, (2, 3): 1.0})
    assert np.allclose(h[:-1] - h[1:], 1, atol=0.01)


def test_a_cycle_is_flat():
    h = metrics.levels(2, {(0, 1): 1.0, (1, 0): 1.0})
    assert abs(h[0] - h[1]) < 0.01


def test_the_share_that_runs_downhill():
    h = np.array([2.0, 1.0, 0.0])
    links = {(0, 1, 0): 3, (2, 0, 0): 1, (1, 2, metrics.REFERENCE): 5}
    assert metrics.downhill(h, links, [False] * 3) == 0.75
    assert metrics.downhill(h, links, [False, False, True]) == 1


def test_tests_are_placed_around_the_code_and_move_none_of_it():
    code = {(0, 1): 1.0}
    alone = metrics.levels(4, code)
    h = metrics.levels(4, {**code, (2, 0): 5.0, (2, 1): 5.0, (3, 1): 1.0}, [0, 0, 1, 1])
    assert np.array_equal(h[:2], alone[:2])
    assert h[2] > h[0] > h[3] - 0.1 > h[1]


def test_calls_from_tests_do_not_make_a_function_plumbing(index):
    ix = index({"app.c": "int app(void){ return work(); }",
                "lib.c": "int work(void){return 1;}",
                "t.c": "".join(f"int t{i}(void){{ return work(); }}\n" for i in range(12))})
    assert not metrics.plumbing(ix.graph, [], [False, False, True])[ix.func("work")]
    aside, among = (metrics.layer_links(ix.graph, [False] * 14, [False, False, quiet])[0, 1]
                    for quiet in (True, False))
    assert aside == among * 2 ** 0.75


def test_a_short_function_that_calls_through_a_table_is_not_plumbing(index):
    ix = index({"a.c": "int act(void){ return deep(); }\nint deep(void){ return 1; }\n"
                       "struct ops o = { .act = act };\n"
                       "int step(struct ops *o){ return o->act(); }\n"
                       + "".join(f"int u{i}(void){{ return step(0); }}\n" for i in range(12))})
    assert not metrics.plumbing(ix.graph, [], [False])[ix.func("step")]


def test_layers_are_seen_through_the_doors_between_them(index):
    ix = index({
        "ops.h": "static inline int dt_write(struct o *o) { return o->ops->do_write(o); }",
        "top.c": '#include "ops.h"\nint top(struct o *o){ return dt_write(o); }',
        "disk.c": "static int disk_write(struct o *o){return 1;}\n"
                  "const struct dt_ops d = { .do_write = disk_write };",
    })
    n = len(ix.facts)
    links = metrics.layer_links(ix.graph, [False] * len(ix.graph.funcs), [False] * n)
    assert (1, 2) in links  # top.c -> disk.c, not only top.c -> ops.h
    h = metrics.levels(n, links)
    assert h[1] > h[2]


def test_plumbing_is_what_the_project_names(index):
    ix = index({"a.c": "void CDEBUG_x(void){}\nint f(void){ CDEBUG_x(); return 0; }"})
    dull = metrics.plumbing(ix.graph, [r"CDEBUG\w*"], [False])
    assert dull[ix.func("CDEBUG_x")] and not dull[ix.func("f")]


def test_linked_files_end_up_nearer_and_runs_agree():
    pairs = np.array([(a, a + 1) for a in range(0, 60, 2)])
    args = (60, pairs, np.ones(len(pairs)), np.zeros(60, dtype=int))
    pos = layout.cluster(*args)
    linked = np.linalg.norm(pos[pairs[:, 0]] - pos[pairs[:, 1]], axis=1).mean()
    rolled = np.linalg.norm(pos - np.roll(pos, 7, axis=0), axis=1).mean()
    assert linked < rolled * 0.6
    assert np.linalg.norm(pos, axis=1).max() <= 1
    assert np.array_equal(pos, layout.cluster(*args))


def test_layouts_of_nothing():
    assert not metrics.levels(3, {}).any()
    alone = layout.cluster(1, np.zeros((0, 2), int), np.zeros(0), np.zeros(1, int))
    assert np.isnan(alone).all()


def test_a_file_with_no_links_has_no_place_among_the_clusters():
    pos = layout.cluster(3, np.array([(0, 2)]), np.ones(1), np.zeros(3, int))
    assert np.isnan(pos[1]).all() and not np.isnan(pos[[0, 2]]).any()


def test_a_short_function_that_many_call_and_that_calls_nothing_is_plumbing(index):
    users = "".join(f"int u{i}(void){{ step(); return get(); }}\n" for i in range(12))
    ix = index({"a.c": "int get(void){ return 1; }\nint deep(void){ return 2; }\n"
                       "int step(void){ return deep(); }\n" + users})
    dull = metrics.plumbing(ix.graph, [], [False])
    assert dull[ix.func("get")]
    assert not dull[ix.func("step")] and not dull[ix.func("deep")]
