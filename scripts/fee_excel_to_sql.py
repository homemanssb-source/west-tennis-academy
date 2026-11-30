"""강사료 엑셀(.xlsx) -> Supabase 용 seed SQL 변환.

사용:  python -I scripts/fee_excel_to_sql.py <엑셀경로> <출력.sql> [연도=2026]

외부 패키지 없이 xlsx(zip+xml)를 직접 읽는다. 출력 SQL 은 db/migration_fee_ledger.sql 실행 후
Supabase SQL Editor 에서 실행한다. 회원 실명과 금액이 들어 있으므로 git 에 올리지 않는다.
"""
import sys
import re
import json
import zipfile
import datetime
import xml.etree.ElementTree as ET

M = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
COLS = 'CDEFGHIJKLMN'
MARKS = {'중단': 'stopped', '-': 'none', '그룹': 'group'}
EMPTY = (None, None)


def load(path):
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall(M + 'si'):
            ss.append(''.join(t.text or '' for t in si.iter(M + 't')))
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    out = {}
    for sh in wb.find(M + 'sheets'):
        t = rels[sh.get(R + 'id')]
        p = 'xl/' + t if not t.startswith('/') else t[1:]
        cells = {}
        for c in ET.fromstring(z.read(p)).iter(M + 'c'):
            v, f, val = c.find(M + 'v'), c.find(M + 'f'), None
            if c.get('t') == 's' and v is not None:
                val = ss[int(v.text)]
            elif c.get('t') == 'inlineStr':
                val = ''.join(x.text or '' for x in c.iter(M + 't'))
            elif v is not None and v.text is not None:
                try:
                    val = float(v.text)
                except ValueError:
                    val = v.text
            m = re.match(r'([A-Z]+)(\d+)', c.get('r'))
            if val is not None or (f is not None and f.text):
                cells[(m.group(1), int(m.group(2)))] = (val, f.text if f is not None else None)
        out[sh.get('name')] = cells
    return out


def q(s):
    if s is None:
        return 'null'
    return "'" + str(s).replace("'", "''") + "'"


def main():
    src, dst = sys.argv[1], sys.argv[2]
    year = int(sys.argv[3]) if len(sys.argv) > 3 else 2026
    wb = load(src)
    warn = []
    sfx = '_회원결제'

    # 강사 순서: 통합대시보드 '강사 정보' 표, 그 외 시트는 뒤에
    dash = wb['통합대시보드']
    coaches = []
    for r in range(6, 13):
        v = dash.get(('A', r), EMPTY)[0]
        if isinstance(v, str) and (v + sfx) in wb:
            coaches.append(v)
    for name in wb:
        if name.endswith(sfx) and name[:-len(sfx)] not in coaches:
            coaches.append(name[:-len(sfx)])

    # 정산 조건: 지급명세서 수식에서 분배율/추가금액 추출, 없으면 통합대시보드 송금액 수식
    terms = {}
    pat = re.compile(r'\*0\.99\*0\.9\*(0\.\d+)(?:\+(\d+))?')
    slip = wb['지급명세서']
    for (col, row), (val, _f) in slip.items():
        if col != 'A' or val not in coaches:
            continue
        mm = re.match(r'(\d{4})-(\d+)월', str(slip.get(('B', row), EMPTY)[0]))
        hit = pat.search(slip.get(('D', row), EMPTY)[1] or '')
        if mm and hit:
            terms[(val, int(mm.group(2)))] = [round(float(hit.group(1)) * 100), int(hit.group(2) or 0)]
    for row in range(20, 40):
        name = dash.get(('A', row), EMPTY)[0]
        if name in coaches and 'FLOOR' in (dash.get(('B', row), EMPTY)[1] or ''):
            for i, col in enumerate('BCDEFGHIJKLM'):
                hit = pat.search(dash.get((col, row), EMPTY)[1] or '')
                if not hit:
                    continue
                d = [round(float(hit.group(1)) * 100), int(hit.group(2) or 0)]
                key = (name, i + 1)
                if key not in terms:
                    terms[key] = d
                elif terms[key] != d:
                    warn.append('%s %d월: 지급명세서 %s != 통합대시보드 %s -> 지급명세서 기준' % (name, i + 1, terms[key], d))

    members, payments, group_hours, totals = [], [], {}, {}
    for ci, coach in enumerate(coaches):
        cells = wb[coach + sfx]
        rows = sorted({r for (c, r) in cells if c == 'B' and r >= 5})
        total_row = next(r for r in rows if '월합계' in str(cells[('B', r)][0]))
        order = 0
        for r in rows:
            if r >= total_row:
                break
            name = str(cells[('B', r)][0]).strip()
            a = cells.get(('A', r), EMPTY)[0]
            if '그룹레슨 시간' in name:
                for i, col in enumerate(COLS):
                    v = cells.get((col, r), EMPTY)[0]
                    if isinstance(v, float) and v:
                        group_hours[(coach, i + 1)] = v
                continue
            if not isinstance(a, float):
                if '그룹레슨 강사료' not in name:
                    warn.append('%s %d행 "%s" 건너뜀 (번호 없음)' % (coach, r, name))
                continue
            order += 1
            mi = len(members)
            members.append((ci, order, name))
            for i, col in enumerate(COLS):
                v, f = cells.get((col, r), EMPTY)
                if f:
                    warn.append('%s %s%d 수식 셀 건너뜀' % (coach, col, r))
                elif isinstance(v, float):
                    payments.append((mi, i + 1, int(round(v)), None))
                    totals[(coach, i + 1)] = totals.get((coach, i + 1), 0) + int(round(v))
                elif isinstance(v, str) and v.strip():
                    mk = MARKS.get(v.strip())
                    if mk:
                        payments.append((mi, i + 1, 0, mk))
                    else:
                        warn.append('%s %s%d 알 수 없는 값 "%s" 건너뜀' % (coach, col, r, v))
        # 이름 없는 행에 금액이 있으면 합계가 달라지므로 경고
        named = set(rows)
        for (c, r), (v, f) in cells.items():
            if c in COLS and 5 <= r < total_row and r not in named and isinstance(v, float) and v:
                warn.append('%s %s%d: 회원명 없는 행에 금액 %s (가져오지 않음)' % (coach, c, r, v))

    deposits = []
    dep = wb.get('방학예약금', {})
    for r in sorted({r for (c, r) in dep if c == 'B' and 6 <= r < 46}):
        name = dep[('B', r)][0]
        amt = dep.get(('C', r), EMPTY)[0]
        if not isinstance(name, str) or not name.strip():
            continue
        if not isinstance(amt, float):
            warn.append('방학예약금 %d행 "%s" 금액 없음 -> 건너뜀' % (r, name))
            continue
        d = dep.get(('D', r), EMPTY)[0]
        paid = None
        if isinstance(d, float):
            paid = (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(d))).isoformat()
        coach = dep.get(('E', r), EMPTY)[0]
        fm = re.match(r'(\d+)월', str(dep.get(('F', r), EMPTY)[0] or ''))
        g = dep.get(('G', r), EMPTY)[0]
        deposits.append((name.strip(), int(amt), paid, coach if isinstance(coach, str) else None,
                         int(fm.group(1)) if fm else None, int(g) if isinstance(g, float) else None))

    # 출력 파일이 .json 이면 scripts/fee_import.mjs 용 데이터로 저장
    if dst.endswith('.json'):
        data = {
            'year': year, 'coaches': coaches,
            'members': [{'coach': coaches[ci], 'sort_order': o, 'name': n} for ci, o, n in members],
            'payments': [{'idx': mi, 'month': mo, 'amount': amt, 'mark': mk} for mi, mo, amt, mk in payments],
            'terms': [{'coach': c, 'month': mo, 'coach_pct': (terms.get((c, mo)) or [50, 0])[0],
                       'extra_amount': (terms.get((c, mo)) or [50, 0])[1], 'group_hours': group_hours.get((c, mo), 0)}
                      for c in coaches for mo in range(1, 13)],
            'deposits': [{'member_name': n, 'amount': a, 'paid_on': p, 'coach_name': c, 'deduct_month': dm, 'deducted_amount': g}
                         for n, a, p, c, dm, g in deposits],
            'warnings': warn,
        }
        with open(dst, 'w', encoding='utf-8') as fh:
            json.dump(data, fh, ensure_ascii=False)
        sys.stdout.reconfigure(encoding='utf-8')
        print('members %d, payment cells %d, deposits %d, warnings %d' % (len(members), len(payments), len(deposits), len(warn)))
        return

    L = [
        '-- 자동 생성: scripts/fee_excel_to_sql.py',
        '-- db/migration_fee_ledger.sql 실행 후 1회 실행. 이미 데이터가 있으면 중단됩니다.',
        'begin;',
        "do $$ begin if exists (select 1 from fee_coaches) then raise exception 'fee_coaches already has data'; end if; end $$;",
        'insert into fee_coaches (name, sort_order) values\n  '
        + ',\n  '.join('(%s, %d)' % (q(c), i + 1) for i, c in enumerate(coaches)) + ';',
        'create temp table _m (idx int, coach text, sort_order int, name text, id uuid default gen_random_uuid()) on commit drop;',
    ]
    for k in range(0, len(members), 200):
        L.append('insert into _m (idx, coach, sort_order, name) values\n  ' + ',\n  '.join(
            '(%d, %s, %d, %s)' % (k + j, q(coaches[ci]), o, q(n)) for j, (ci, o, n) in enumerate(members[k:k + 200])) + ';')
    L.append('insert into fee_members (id, coach_id, name, sort_order) '
             'select _m.id, c.id, _m.name, _m.sort_order from _m join fee_coaches c on c.name = _m.coach;')
    for k in range(0, len(payments), 500):
        L.append('insert into fee_payments (member_id, year, month, amount, mark) '
                 'select _m.id, %d, v.month, v.amount, v.mark from (values\n  ' % year
                 + ',\n  '.join('(%d, %d, %d, %s)' % (mi, mo, amt, q(mk)) for mi, mo, amt, mk in payments[k:k + 500])
                 + '\n) as v(idx, month, amount, mark) join _m on _m.idx = v.idx;')
    tv = []
    for c in coaches:
        for mo in range(1, 13):
            pct, extra = terms.get((c, mo), [None, 0])
            if pct is None:
                warn.append('%s %d월 분배율을 찾지 못함 -> 50%% 적용' % (c, mo))
                pct = 50
            tv.append('(%s, %d, %d, %d, %s)' % (q(c), mo, pct, extra, group_hours.get((c, mo), 0)))
    L.append('insert into fee_coach_months (coach_id, year, month, coach_pct, extra_amount, group_hours) '
             'select c.id, %d, v.month, v.pct, v.extra, v.gh from (values\n  ' % year + ',\n  '.join(tv)
             + '\n) as v(coach, month, pct, extra, gh) join fee_coaches c on c.name = v.coach;')
    if deposits:
        L.append('insert into fee_deposits (year, member_name, amount, paid_on, coach_name, deduct_month, deducted_amount) values\n  '
                 + ',\n  '.join('(%d, %s, %d, %s, %s, %s, %s)' % (
                     year, q(n), a, q(p), q(c), 'null' if dm is None else dm, 'null' if g is None else g)
                     for n, a, p, c, dm, g in deposits) + ';')
    L.append('commit;')
    with open(dst, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(L) + '\n')

    summary = {
        'coaches': coaches, 'members': len(members), 'payment_cells': len(payments), 'deposits': len(deposits),
        'revenue': {c: [totals.get((c, m), 0) for m in range(1, 13)] for c in coaches},
        'terms': {c: [terms.get((c, m)) for m in range(1, 13)] for c in coaches},
        'group_hours': {'%s-%d' % k: h for k, h in group_hours.items()},
        'warnings': warn,
    }
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False))


main()
