export const template = `
<!DOCTYPE html>
<html lang="{{ cossackLang }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta name="color-scheme" content="light dark">
        <script nonce="{{ cossackNonce }}">
          (function () {
            var saved = (document.cookie.match(/(?:^|; )cs-theme=(light|dark)/) || [])[1];
            var theme = saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            var root = document.documentElement;
            root.classList.toggle('dark', theme === 'dark');
            root.style.colorScheme = theme;
          })();
        </script>
        {{ cossackScripts }}
    </head>
    <body class="antialiased">
        {{ cossackBody }}
    </body>
</html>
`;
