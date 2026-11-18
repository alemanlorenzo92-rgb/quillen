import base64
uri='data:image/png;base64,'+base64.b64encode(open('logo.png','rb').read()).decode()
h=open('index.html').read(); css=open('styles.css').read().replace('url(logo.png)',f'url({uri})')
js=open('app.js').read().replace("'logo.png'",f"'{uri}'").replace('src="logo.png"',f'src="{uri}"')
h=h.replace('<link rel="stylesheet" href="styles.css">',f'<style>{css}</style>')
h=h.replace('<script src="catalog.js"></script>',f'<script>{open("catalog.js").read()}</script>')
h=h.replace('<script src="app.js"></script>',f'<script>{js}</script>')
open('dist/distrilab-prototipo.html','w').write(h)
print(len(h))
