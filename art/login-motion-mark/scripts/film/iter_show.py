"""Resumo compacto de iter-report.json (rodada 5): python iter_show.py <dir> [<dir>...]"""
import json
import os
import sys
for d in sys.argv[1:]:
    for root, _, files in os.walk(d):
        if "iter-report.json" not in files:
            continue
        r = json.load(open(os.path.join(root, "iter-report.json")))
        for f, fr in r["frames"].items():
            x = fr.get("r5") or {}
            gb, rt, dt, rg = x.get("glazed_body", {}), x.get("raw_top", {}), x.get("dot", {}), x.get("ring", {})
            print("%s f%s %s" % (os.path.relpath(root, d) or ".", f, fr.get("passed")))
            print("   esm %s S%.3f V%.3f L%.3f dE%.1f p95/05 %.2f lit %s dE%.1f S>.85 %.1f%%" % (
                gb.get("hex"), gb.get("sat", 0), gb.get("val", 0), gb.get("L_p50", 0), gb.get("dE_cta", 0), gb.get("p95_p05", 0),
                gb.get("lit_third_hex"), gb.get("lit_third_dE_cta", 0), gb.get("top_sat_gt085_pct", 0)))
            print("   cru %s h%.1f S%.3f L%.4f ratio %.3f dL* %s %s mini %s" % (
                rt.get("hex"), rt.get("hue", 0), rt.get("sat", 0), rt.get("L_p50", 0), x.get("raw_over_glazed_body", 0),
                x.get("dLstar_piece_mean"), x.get("Lstar_pieces"), x.get("mini64_glazed_over_raw")))
            bar = dt.get("bar") or {}
            print("   ponto mean/body %.2f p50/body %.2f p99.5 %.3f lat %.4f bar %s/%s" % (
                dt.get("mean_over_body", 0), dt.get("p50_over_body", 0), dt.get("p995", 0), dt.get("side_p50") or 0,
                bar.get("contrast_p99_p50"), bar.get("bar_frac")))
            bd = x.get("band", {})
            print("   faixa %s  anel %s h%.1f S%.3f estria %.4f%%  L>.6 %s" % (
                {k: (v["minor_over_major"], (v.get("edges") or {}).get("rise_rel"), (v.get("edges") or {}).get("fall_rel")) for k, v in bd.items()},
                rg.get("hex"), rg.get("hue", 0), rg.get("sat", 0), rg.get("streak_pct_frame", 0), (x.get("frame") or {}).get("L06_pct")))
