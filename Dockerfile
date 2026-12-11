FROM nginx:alpine

COPY index.html style.css app.js /usr/share/nginx/html/
COPY data/ /usr/share/nginx/html/data/

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://localhost/index.html || exit 1

CMD ["nginx", "-g", "daemon off;"]
