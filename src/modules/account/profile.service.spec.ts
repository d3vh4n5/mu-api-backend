import { BadRequestException } from '@nestjs/common';
import { ProfileService } from './profile.service';
import { wzMd5Password } from 'src/common/security/wz-md5';

jest.mock('src/prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('src/common/email/email.service', () => ({ EmailService: class {} }));

function setup(mail: string | null = 'hans@example.com') {
  const account = {
    memb_guid: 7,
    memb___id: 'HansAdmin',
    memb__pwd: wzMd5Password('Eva2026', 'HansAdmin'),
    memb_name: 'Hans Pérez ',
    mail_addr: mail,
  };
  const prisma = {
    mEMB_INFO: {
      findFirst: jest.fn().mockResolvedValue(account),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const emailService = {
    sendPasswordChangedEmail: jest.fn().mockResolvedValue({}),
  };
  const service = new ProfileService(prisma as never, emailService as never);
  return { service, prisma, emailService };
}

describe('ProfileService.changePassword', () => {
  it('cambia el hash y avisa por correo', async () => {
    const { service, prisma, emailService } = setup();
    await expect(
      service.changePassword(
        'HansAdmin',
        { currentPassword: 'Eva2026', newPassword: 'Nueva123' },
        '1.2.3.4',
      ),
    ).resolves.toHaveProperty('message');

    const [{ data }] = prisma.mEMB_INFO.update.mock.calls[0] as [
      { data: { memb__pwd: Buffer } },
    ];
    expect(data.memb__pwd).toEqual(wzMd5Password('Nueva123', 'HansAdmin'));
    expect(emailService.sendPasswordChangedEmail).toHaveBeenCalledWith(
      { email: 'hans@example.com', name: 'Hans Pérez' },
      expect.objectContaining({ account: 'HansAdmin', ip: '1.2.3.4' }),
    );
  });

  it('rechaza la contraseña actual incorrecta sin tocar nada', async () => {
    const { service, prisma, emailService } = setup();
    await expect(
      service.changePassword(
        'HansAdmin',
        { currentPassword: 'eva2026', newPassword: 'Nueva123' },
        null,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.mEMB_INFO.update).not.toHaveBeenCalled();
    expect(emailService.sendPasswordChangedEmail).not.toHaveBeenCalled();
  });

  it('rechaza repetir la misma contraseña', async () => {
    const { service } = setup();
    await expect(
      service.changePassword(
        'HansAdmin',
        { currentPassword: 'Eva2026', newPassword: 'Eva2026' },
        null,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('si falla el aviso, la contraseña igual queda cambiada', async () => {
    const { service, prisma, emailService } = setup();
    emailService.sendPasswordChangedEmail.mockRejectedValueOnce(
      new Error('brevo'),
    );
    await service.changePassword(
      'HansAdmin',
      { currentPassword: 'Eva2026', newPassword: 'Nueva123' },
      null,
    );
    expect(prisma.mEMB_INFO.update).toHaveBeenCalled();
  });
});
