def report(rows,issues):
    from bnf_agent.quality.validator import coverage
    counts={}
    for r in rows:
        k=f'{r["asset_class"]}:{r["instrument"]}'; counts[k]=counts.get(k,0)+1
    by_code={}
    for x in issues: by_code[x["code"]]=by_code.get(x["code"],0)+1
    return {"stream_record_counts":counts,"field_coverage":coverage(rows),"issue_counts":by_code,
            "total_records":len(rows),"total_issues":len(issues)}
