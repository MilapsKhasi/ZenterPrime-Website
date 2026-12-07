Final Architecture
===================

- User chooses plan
- Enters their email, business name, and PIN
- Submits their information > frontend stores it into license_reservation table
- User clicks on pay button > opens razorpay payment window and sends order_id to license_reservation table
- Completes the payment > sends order_id, payment_id and signature from Razorpay to license_payments

If payment succeeds : 
- Razorpay accepts payments
- The entry from license_payments got status updated to 'paid'
- If the status is paid, licenses table will get the information of payment and plan details. Frontend will create row inside that table with the plan details, user info, and payment details. And creating license_key will sent by backend to frontend as it is and frontend will show at the end. Backend will make that key in users information row and it will convert into 256-SHA hashed form.
- User enters the license key and email into zenterprime, frontend will look for the entered email in licenses table, if matched, it will just let the user enter the application along with the plan that is shown in the database

If payment fails :
- The entry from license_payments got status updated to 'failed'
- The entry won't go up inside licenses table
- It will keep that user email in reserved state as it is so user can login to that account to complete payment.