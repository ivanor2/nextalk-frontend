# ==============================================================================
# Dockerfile — NexTalk Messenger Web Client (PHP 8.2 + Apache)
# ==============================================================================

FROM php:8.2-apache

# Установка системных зависимостей и PHP-расширений (gd)
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libpng-dev \
    libjpeg-dev \
    libfreetype6-dev \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j$(nproc) gd \
    && a2enmod rewrite headers \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /var/www/html

# Копируем исходный код
COPY . /var/www/html/

# Настройка скрипта точки входа
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && \
    chmod +x /usr/local/bin/docker-entrypoint.sh

# Создаем папку uploads и настраиваем права
RUN mkdir -p /var/www/html/uploads && \
    chown -R www-data:www-data /var/www/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://127.0.0.1/landing.html || curl -f http://127.0.0.1/login.php || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["apache2-foreground"]
