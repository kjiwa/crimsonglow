---
layout: null
---
// Inbound links of the form /~kjiwa/#/slug still exist. Fragments never reach the
// server, so a 301 can't fix them — this recovers the reader, not the link equity.
(function () {
  var route = /^#\/([^/]+)\/?$/.exec(location.hash);
  if (!route) return;
  var slug = route[1];
  var legacy = {
{%- for entry in site.data.redirects %}
    {{ entry[0] | split: "/" | last | remove: ".html" | jsonify }}: {{ entry[1] | jsonify }}{% unless forloop.last %},{% endunless %}
{%- endfor %}
  };
  if (Object.prototype.hasOwnProperty.call(legacy, slug)) {
    location.replace(legacy[slug]);
    return;
  }
  var urls = [{% for post in site.posts %}{{ post.url | jsonify }}{% unless forloop.last %}, {% endunless %}{% endfor %}];
  var match = urls.find(function (url) {
    var name = url.split("/").pop().replace(/\.html$/, "");
    return name === slug || name.indexOf(slug) === 0;
  });
  if (match) location.replace(match);
})();
