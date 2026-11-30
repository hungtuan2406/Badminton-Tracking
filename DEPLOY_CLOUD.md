# Hướng dẫn Deploy Miễn Phí 24/7 lên Cloud Free (Render / Koyeb — 0đ)

Ứng dụng **Badminton Vision PRO** đã được đóng gói sẵn để chạy 24/7 trên **Render Free** hoặc **Koyeb Free** mà không cần bật máy tính và **tự có HTTPS chuẩn** để mọi điện thoại iPhone/Android mở Camera 60fps.

> **Tính năng bảo mật khi chạy Cloud công khai:**
> * Mỗi trình duyệt tự động có **Mã Phòng riêng (`room_...`)** lưu trên máy, không nhìn thấy hay xóa nhầm video của người lạ.
> * Có nút **Đổi phòng / Link phòng** để cả nhóm/CLB dùng chung 1 kho lịch sử nếu muốn.
> * Server tự động giới hạn bộ nhớ tạm (`MAX_VIDEO_STORAGE_MB=320`) để không bị lỗi đầy ổ cứng container Free.

---

## Bước 1: Đưa thư mục `badminton-vision` lên GitHub (miễn phí)
1. Tạo 1 repository mới trên GitHub (ví dụ `badminton-vision-pro`, chế độ **Public** hoặc **Private** đều được).
2. Upload toàn bộ nội dung bên trong thư mục `C:\Users\Tuan Hung\Downloads\themes\badminton-vision` lên repository đó *(file `.gitignore` đã tự loại bỏ các video cũ trong `data/videos/`, chỉ giữ code + model AI `tracknet3_fp16.onnx` 22.7 MB)*.

---

## Bước 2A: Deploy lên **Render Free** (khuyên dùng — dễ nhất, không cần thẻ ngân hàng)
1. Đăng nhập [https://dashboard.render.com](https://dashboard.render.com) bằng tài khoản GitHub.
2. Bấm **New + → Blueprint** (hoặc **Web Service**) và chọn repo GitHub vừa tạo:
   * Nếu chọn **Blueprint**: Render tự đọc file `render.yaml` có sẵn và cấu hình hết cho bạn!
   * Nếu chọn **Web Service** thủ công:
     * **Instance Type:** `Free` ($0/tháng)
     * **Runtime:** `Node`
     * **Build Command:** `node --version` *(để trống hoặc lệnh kiểm tra nhẹ vì app không dùng npm package ngoài)*
     * **Start Command:** `node server.js`
     * **Health Check Path:** `/api/health`
     * **Environment Variables:** thêm `NODE_ENV=production`, `CLOUD_MODE=1`, `DISABLE_LOCAL_HTTPS=1`
3. Bấm **Deploy Web Service** → đợi ~1–2 phút là có ngay link **`https://ten-app.onrender.com`** chạy 24/7!

---

## Bước 2B: Hoặc Deploy lên **Koyeb Free** (dùng `Dockerfile` — ít sleep hơn)
1. Đăng nhập [https://app.koyeb.com](https://app.koyeb.com) bằng tài khoản GitHub.
2. Bấm **Create Web Service → GitHub**, chọn repo vừa tạo.
3. Ở mục **Builder**: chọn **Docker** (Koyeb tự dùng file `Dockerfile` có sẵn trong thư mục `badminton-vision`).
4. Ở mục **Instance**: chọn **Free** → đặt Port **`3099`** → **Health check path:** `/api/health`.
5. Bấm **Deploy** → sau ~2 phút nhận ngay link **`https://ten-app.koyeb.app`**.

---

## Lưu ý khi dùng bản Cloud Free (0đ)
* **Thời gian thức dậy (Cold Start):** Trên gói Free, nếu 15 phút không ai truy cập, server sẽ tự nghỉ — lần mở lại đầu tiên chờ khoảng `30–50 giây` là chạy lại mượt bình thường.
* **Lưu video lâu dài:** Gói Free dùng ổ cứng tạm của container, khi server khởi động lại video tạm sẽ mất. Sau mỗi trận, bạn bấm **⬇ Tải Video Có Thông Số** về thẳng điện thoại/máy tính để giữ vĩnh viễn.

---

## Bước 3 (Tùy chọn — 2 phút): Bật nút "Đăng nhập bằng Google" thật

Mặc định app đã chạy sẵn **Đăng ký / Đăng nhập bằng Email & Mật khẩu**. Để bật thêm nút **Continue with Google** chính chủ:

1. Vào **[Google Cloud Console](https://console.cloud.google.com/apis/credentials)** (miễn phí).
2. Bấm **Create Credentials → OAuth client ID** *(nếu lần đầu chưa tạo OAuth consent screen thì chọn **External** → điền tên app `Badminton Vision PRO` → Save)*.
3. Chọn **Application type:** `Web application`.
4. Ở mục **Authorized JavaScript origins**, bấm **Add URI** và thêm:
   * `https://badminton-vision-pro.onrender.com` *(đúng link Render của bạn)*
   * `http://localhost:3099` *(nếu muốn test cả trên máy)*
5. Bấm **Create** → Copy mã **`Client ID`** (dạng `123456-xxxx.apps.googleusercontent.com`).
6. Mở **Render Dashboard → `badminton-vision-pro` → Environment** → thêm biến **`GOOGLE_CLIENT_ID`** = mã vừa copy → bấm **Save, rebuild, and deploy**.

Xong! Nút **Đăng nhập bằng Google** sẽ tự động xuất hiện ngay trên trang web của bạn.
