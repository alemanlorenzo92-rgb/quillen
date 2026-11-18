# Distrilab · Prototipo web

Prototipo navegable del catálogo, presupuestos y pedidos por WhatsApp de Distrilab.

- `index.html`: la web lista para publicar (un solo archivo).
- `src/`: código fuente. Para regenerar `index.html` después de editar: `cd src && mkdir -p dist && python3 build.py && cp dist/distrilab-prototipo.html ../index.html`.

Deploy en Netlify: importar el repo, sin comando de build, carpeta de publicación `.`.
