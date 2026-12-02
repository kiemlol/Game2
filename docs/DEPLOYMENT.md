# Máy chủ online riêng

Bản này phục vụ client, API tài khoản và WebSocket trên cùng một domain của bạn. Không dùng Supabase hay WebSocket của Tu Tiên Pixel gốc. Tài khoản, nhân vật và tiền tệ thuộc thế giới riêng; không tự chuyển dữ liệu hoặc mật khẩu từ máy chủ gốc.

## Chạy bằng Node.js

Cần Node.js 24. Từ thư mục dự án:

```sh
npm --prefix server ci
npm run build
npm start
```

Mở `http://localhost:3001/?choi`. Dữ liệu mặc định ở `server/data/world.json`. Giữ nguyên file này khi cập nhật hoặc khởi động lại. Không phục vụ thư mục `server/data` ra HTTP và không đưa file này lên Git.

## Chạy bằng Docker

```sh
docker compose up -d --build game
```

Mặc định chỉ lắng nghe HTTP trên `127.0.0.1:3001`. Dữ liệu được giữ trong volume `game_data`.

## Đưa lên VPS với HTTPS/WSS

1. Trỏ DNS domain mới tới VPS có Docker Compose và mở cổng 80/443.
2. Sao chép `.env.example` thành `.env`, đặt `GAME_DOMAIN` và `ALLOWED_ORIGINS` đúng domain mới, ví dụ `https://game.example.com`. Không thêm đường dẫn `/?choi` vào origin.
3. Chạy:

```sh
docker compose --profile public up -d --build
```

Caddy cấp chứng chỉ HTTPS và chuyển tiếp WebSocket tới dịch vụ `game`. Client tự lấy địa chỉ API và WebSocket từ domain đang mở. Không cần chép thông tin Supabase hoặc key game gốc vào cấu hình.

## Kiểm tra và sao lưu

- `GET /health` kiểm tra tiến trình; trạng thái healthy không xác nhận mọi tính năng gameplay.
- `npm test` chạy kiểm tra của backend và cấu hình client.
- Sao lưu volume `game_data` khi dừng game hoặc sao lưu file bằng cơ chế snapshot của máy chủ. File chứa dữ liệu người chơi và hash mật khẩu/phiên, cần bảo quản riêng.
- Một tiến trình Node quản lý một thế giới. Chưa hỗ trợ nhiều replica hoặc nhiều tiến trình ghi chung file dữ liệu.

Sites cũ đang là hosting tĩnh, không chạy được tiến trình Node/WebSocket này. Chỉ thay đổi file trên Sites không tạo ra máy chủ online riêng. Cần triển khai backend mới trên VPS/dịch vụ phù hợp trước khi dùng domain đó cho bản online công khai.
