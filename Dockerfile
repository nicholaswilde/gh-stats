FROM nginx:alpine

COPY public/ /usr/share/nginx/html/

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://localhost/index.html || exit 1

CMD ["nginx", "-g", "daemon off;"]
