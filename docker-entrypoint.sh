#!/bin/bash
set -e

mkdir -p /var/www/html/uploads /var/www/html/data

# Гарантируем наличие защиты в папке загрузок даже при монтировании внешнего volume
if [ ! -f /var/www/html/uploads/.htaccess ]; then
    cat << 'EOF' > /var/www/html/uploads/.htaccess
Options -Indexes -ExecCGI

<IfModule mod_php.c>
    php_flag engine off
</IfModule>
<IfModule mod_php7.c>
    php_flag engine off
</IfModule>

<FilesMatch "\.(php|phtml|php[0-9]|phar|pl|py|jsp|asp|sh|cgi|bat|cmd|exe)$">
    Require all denied
</FilesMatch>

<FilesMatch "\.(html|htm|svg|xhtml|xml)$">
    <IfModule mod_headers.c>
        Header set Content-Disposition "attachment"
        Header set X-Content-Type-Options "nosniff"
    </IfModule>
</FilesMatch>
EOF
fi

if [ ! -f /var/www/html/data/.htaccess ]; then
    echo "Require all denied" > /var/www/html/data/.htaccess
fi

chown -R www-data:www-data /var/www/html/uploads /var/www/html/data 2>/dev/null || true
chmod 775 /var/www/html/uploads /var/www/html/data 2>/dev/null || true

exec "$@"
