# K-apt 엑셀(단지_기본정보.xlsx) → split_output/kapt_detail.json  (주차 지하·지상, 승강기, CCTV, 충전기, 편의시설)
#   실행: python scripts/build_kapt_detail.py "엑셀 경로"      (openpyxl 필요)
#   엑셀은 k-apt.go.kr 자료실에서 누구나 받는 공개 자료. 새로 받으면 다시 실행하면 된다.
#   g지상 u지하 주차 / e승강기 (es=1 이면 승객용만) / c CCTV / h홈네트워크 / v충전기 vf급속 vo외부인가능 / r등록차량 / b지하층 / f음식물 / w편의시설 / s구조 / d시행사
import sys, json, re, os, warnings
warnings.filterwarnings('ignore')
import openpyxl
src = sys.argv[1]; root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'split_output')
ws = openpyxl.load_workbook(src, read_only=True).worksheets[0]
ws.reset_dimensions()   # 이 엑셀은 줄 수가 1줄로 잘못 적혀 있다
it = ws.iter_rows(values_only=True); next(it); H = {h: i for i, h in enumerate(next(it))}
ours = {a['code']: a for a in json.load(open(os.path.join(root, 'coords_all_apt.json'), encoding='utf-8'))}
WF = ['노인정', '보육시설', '유치원', '문고', '주민공동시설', '커뮤니티공간', '휴게시설', '어린이놀이터', '자전거보관소']
out = {}
for r in it:
    a = ours.get(r[H['단지코드']])
    if not a: continue
    def s(h):
        v = re.sub(r'\s+', ' ', str(r[H[h]] if r[H[h]] is not None else '')).strip()
        return '' if v in ('-', '기타', '.', '0', '없음', '미정') else v
    def n(h):
        try: return max(0, int(float(str(r[H[h]]).replace(',', ''))))
        except Exception: return 0
    un = int(a.get('units') or 0); o = {}
    g, u = n('지상주차대수'), n('지하주차대수')
    if g + u and g + u == int(a.get('totalPark') or 0): o['g'] = g; o['u'] = u
    el = [n('승강기(' + k + ')') for k in ('승객용', '화물용', '승객+화물', '장애인', '비상용', '기타')]; nz = [x for x in el if x]
    # 같은 승강기를 승객용·비상용 두 칸에 적은 단지가 많다 → 더하지 않고 승객용만 쓴다
    if len(nz) == 1: o['e'] = nz[0]
    elif el[0]: o['e'] = el[0]; o['es'] = 1
    if o.get('e') and un and un / o['e'] < 5: o.pop('e'); o.pop('es', None)
    c = n('CCTV대수')
    if c and (not un or c <= max(300, un * 3)): o['c'] = c
    if s('홈네트워크') == '유': o['h'] = 1
    vg, vu = n('전기차 충전시설 설치대수(지상)'), n('전기차 충전시설 설치대수(지하)')
    if vg + vu:
        o['v'] = vg + vu
        f = sum(int(x[1]) for x in re.findall(r'\|([^|]*급속)\|(\d+)\|', str(r[H['전기차충전시설(상세)']] or '')))
        if 0 < f <= vg + vu: o['vf'] = f
        if (vg and s('외부인개방여부(지상)') == '외부인허용') or (vu and s('외부인개방여부(지하)') == '외부인허용'): o['vo'] = 1
    car = n('차량보유대수(전체)')
    if un and 0.3 <= car / un <= 3: o['r'] = car
    b = n('지하층수')
    if 0 < b <= 8: o['b'] = b
    if s('음식물 처리방법'): o['f'] = s('음식물 처리방법')
    w = [x.strip() for x in str(r[H['부대복리시설']] or '').split(',')]; w = ''.join(str(i) for i, k in enumerate(WF) if k in w)
    if w: o['w'] = w
    if s('건물구조'): o['s'] = s('건물구조')
    if 1 < len(s('시행사')) <= 30: o['d'] = s('시행사')
    if o: out[a['code']] = o
p = os.path.join(root, 'kapt_detail.json'); t = p + '.tmp-' + str(os.getpid())
open(t, 'w', encoding='utf-8').write(json.dumps(out, ensure_ascii=False, separators=(',', ':'), sort_keys=True)); os.replace(t, p)
import collections
print(len(out), os.path.getsize(p), collections.Counter(k for o in out.values() for k in o)); print(out.get('A10020398'), out.get('A46771202'))
