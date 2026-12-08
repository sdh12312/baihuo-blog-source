# d2b on AIR

一个个人文学博客，内含公开页面、写作台、内容 API 和刊物阅读器。前端使用原生 HTML、CSS 和 JavaScript，服务端使用 Flask 和 SQLite。

## 本地启动

需要 Python 3.10 或更新版本。

```sh
python -m pip install -r requirements.txt
python scripts/serve.py
```

打开 [博客](http://127.0.0.1:4173/?view=public) 或 [写作台](http://127.0.0.1:4173/admin)。首次进入写作台时设置密码。内容保存在本地 `data/` 目录。

`design/` 存放前端源码，`scripts/` 存放服务端代码、内容工具和测试。站主联系方式可在 `design/archive-data.js` 中填写。接入自己的刊物时，可使用 `scripts/build_citrullus_preview.py --help` 查看转换工具用法，再配置刊物入口与资源目录。

## 检查

```sh
python scripts/check.py
python scripts/test_server.py
python scripts/test_production.py
python scripts/test_visitor_gateway.py
```

静态检查额外需要 Node.js。测试在本地运行。

## 许可证

本站自有代码采用 [MIT](LICENSE)。刊物页面中的刊名及站点文案与作品内容保留原有权利。Three.js 和字体依照各自的许可证分发，许可文件随资源保存在 `design/vendor/` 和 `design/fonts/`。
