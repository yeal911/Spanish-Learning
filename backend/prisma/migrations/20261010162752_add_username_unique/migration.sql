-- POLA-67：User.username 加唯一约束，保证学生端"用户名或邮箱"登录
-- （identifier 含 @ 走 email，否则走 username）可无歧义定位账号。
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
