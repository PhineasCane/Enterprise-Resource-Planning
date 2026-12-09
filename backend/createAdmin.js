require("dotenv").config();
const bcrypt = require("bcryptjs");
const { User, sequelize } = require("./src/models");

async function createAdminUser() {
  try {
    const email = process.env.ADMIN_EMAIL || "admin@erp.com";
    const password = process.env.ADMIN_PASSWORD;
    const shouldReset = process.argv.includes("--reset");

    const existingAdmin = await User.findOne({ where: { email } });

    if (existingAdmin) {
      if (shouldReset) {
        if (!password) {
          console.error("❌ ADMIN_PASSWORD environment variable is required to reset the admin password.");
          await sequelize.close();
          process.exit(1);
        }
        const hashedPassword = await bcrypt.hash(password, 12);
        await existingAdmin.update({ password: hashedPassword, isActive: true });
        console.log(`✅ Admin user (${email}) password updated and account activated.`);
      } else {
        console.log(`Admin user (${email}) already exists. Pass --reset with ADMIN_PASSWORD set to update it.`);
      }
      await sequelize.close();
      process.exit(0);
    }

    if (!password) {
      console.error("❌ ADMIN_PASSWORD environment variable is required to create an admin user.");
      await sequelize.close();
      process.exit(1);
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    await User.create({
      name: process.env.ADMIN_NAME || "Admin User",
      email,
      password: hashedPassword,
      role: "Admin",
      phone: process.env.ADMIN_PHONE || null,
      address: process.env.ADMIN_ADDRESS || null,
      isActive: true
    });

    console.log(`✅ Admin user created successfully (${email}).`);

    await sequelize.close();
    process.exit(0);
  } catch (error) {
    console.error("❌ Error creating admin user:", error.message);
    await sequelize.close();
    process.exit(1);
  }
}

createAdminUser();