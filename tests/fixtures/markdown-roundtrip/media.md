# Media round trip

An embed written with the watch URL is normalized to its embeddable form:

![embed](https://www.youtube.com/watch?v=abc123XYZ)

A diagram lives at the authorized asset route:

![Diagram](/api/workspaces/ws-1/knowledge/pages/page-1/assets/asset-1/content?name=diagram.png)

Text with an inline image ![icon](https://example.com/icon.png) in a sentence.

A sentinel for an unknown provider stays a plain image reference:

![embed](https://example.com/not-a-video)
