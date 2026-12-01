from argparse import ArgumentParser
from html import unescape
from pathlib import Path
import re
from fontTools import subset
from fontTools.ttLib import TTFont

parser = ArgumentParser(description='로컬 명조 글꼴에서 제목과 소개 문장에 필요한 글자를 추립니다.')
parser.add_argument('--source-font', type=Path, required=True)
parser.add_argument('--font-index', type=int, default=1)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent.parent
parts = [''.join(chr(i) for i in range(32, 127)), '가나다·…–—−→「」〈〉《》목표 영역과 질문참여 화면응답 결과첫클릭']
for path in (root / 'frontend-vanilla-js').rglob('*.html'):
    text = path.read_text()
    parts.extend(re.findall(r'<h[12]\b[^>]*>([\s\S]*?)</h[12]>', text))
    parts.extend(re.findall(r'<p\b[^>]*class="[^"]*\b(?:lead|desk-lead)\b[^"]*"[^>]*>([\s\S]*?)</p>', text))
chars = unescape(re.sub(r'<[^>]*>', '', ''.join(parts)))
font = TTFont(args.source_font, fontNumber=args.font_index)
options = subset.Options()
options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14, 16, 17]
options.layout_features = ['ccmp', 'locl', 'kern']
options.hinting = False
subsetter = subset.Subsetter(options=options)
subsetter.populate(text=chars)
subsetter.subset(font)
names = {1: 'Lens Myeongjo', 2: 'Regular', 3: 'LensMyeongjo-Regular', 4: 'Lens Myeongjo Regular', 6: 'LensMyeongjo-Regular', 16: 'Lens Myeongjo', 17: 'Regular'}
for name_id, value in names.items():
    for platform, encoding, language in [(3, 1, 1033), (1, 0, 0)]:
        font['name'].setName(value, name_id, platform, encoding, language)
if 'CFF ' in font:
    cff = font['CFF '].cff
    cff.fontNames = ['LensMyeongjo-Regular']
    cff.topDictIndex[0].FamilyName = 'Lens Myeongjo'
    cff.topDictIndex[0].FullName = 'Lens Myeongjo Regular'
font.flavor = 'woff2'
output = root / 'frontend-vanilla-js/assets/lens-myeongjo.woff2'
font.save(output)
print(f'명조 글꼴: {len(set(chars))}자, {output.stat().st_size:,}바이트')
