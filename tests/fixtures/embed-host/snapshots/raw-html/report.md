# 原始 HTML 样本

下面是一段原始 HTML 块，快照页不显示它，原文里看得到。

<div class="box">
<script>window.ran = "block";</script>
<p onclick="window.ran = 'click'">盒子里的字</p>
</div>

<iframe src="https://example.com/"></iframe>

<img src="missing.png" onerror="window.ran = 'onerror'">

行内的 <b>粗体</b> 照常显示，行内的 <script>window.ran = 'inline'</script> 不跑。

[一个网址](https://example.com/) 和 [旁边的文件](./other.md)。

