# The token ids Hugging Face's own tokenizers give for a set of prompts, for anima_test.cpp to match (decision 324).
#   python3 -m venv v && v/bin/pip install tokenizers && v/bin/python make_fixture.py <qwen_tokenizer.json> <t5_tokenizer.json> > fixture.json
import json, sys
from tokenizers import Tokenizer

TEXTS = [
    "1girl, solo, long hair, looking at viewer, smile, blue eyes, cherry blossoms",
    "masterpiece, best quality, (detailed eyes:1.2), [simple background]",
    "A cat sitting on a windowsill at dusk, oil painting",
    "  leading and trailing spaces   ",
    "many    spaces\tand\ttabs\nand\nnew lines\r\nhere",
    "don't I'LL we've THEY'RE it's",
    "numbers 1234567 and 3.14159 and 2025-12-04",
    "日本語のプロンプト、桜と富士山",
    "中文提示词：一只猫在月光下",
    "한국어 프롬프트 고양이",
    "Ünïcödé café naïve résumé",
    "é combining accent and Å",
    "ＦＵＬＬＷＩＤＴＨ　ｔｅｘｔ　１２３",
    "ligature ﬁ ﬂ, superscript x² and ½, roman Ⅻ, ellipsis… “quotes” — dash",
    "emoji 🐱🌸✨ and flags 🇯🇵 and zwj 👩‍👩‍👧",
    "special </s> and <|endoftext|> and <pad> tokens",
    "Привет мир, γειά σου κόσμε, مرحبا بالعالم",
    "url https://example.com/path?q=1&b=2 #tag @user",
    "",
    " ",
    "x",
    "line one\n\n\nline two",
    "trailing newline\n",
    "tab\there",
    "‘single’ «guillemets» ‹›",
    " non-breaking space em space",
    "soft­hyphen and zero​width",
    "ＡＢＣ ａｂｃ ｶﾀｶﾅ",
    "   ",
    " \n ",
    "a  b   c    d",
    "ｶﾞｷﾞ halfwidth voiced, ﾊﾟ",
    "𝓯𝓪𝓷𝓬𝔂 𝕥𝕖𝕩𝕥 ①②③ ㈱ ㍿ ™ ℃",
    "Hangul jamo 한 vs 한",
    "Zalgo t̷̢e̴s̵t̶ text",
    "</s></s><pad>",
    "<|im_start|>user<|im_end|>",
    "CamelCaseWords and snake_case_words and kebab-case-words",
    "UPPER lower MiXeD",
    "a,b,c;d:e!f?g",
    "(((nested))) [[[brackets]]] {{{braces}}}",
    "1girl, 2boys, 3others, 10+ figures",
    "naïve vs naïve",
    "\u200d\u200dzero width joiners",
    "tab\t\ttwo tabs",
    "score_9, score_8_up, rating_safe, 1boy, (black hair:0.8), very long tag list with many words to check longer prompts work",
]

q = Tokenizer.from_file(sys.argv[1])
t = Tokenizer.from_file(sys.argv[2])
out = []
for s in TEXTS:
    out.append({"text": s, "qwen": q.encode(s, add_special_tokens=False).ids, "t5": t.encode(s).ids})
json.dump(out, sys.stdout, ensure_ascii=False, indent=0)
