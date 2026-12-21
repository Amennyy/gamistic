// PROJECT FRONTLINE - first-person soldier.
// Movement tuning mirrors shared/constants.js (see Core/PFGameSettings).

#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "Core/PFTypes.h"
#include "PFCharacter.generated.h"

class UCameraComponent;
class USkeletalMeshComponent;
class UPFWeaponComponent;
class UPFHealthComponent;
class APFPlayerState;

UCLASS()
class PROJECTFRONTLINE_API APFCharacter : public ACharacter
{
	GENERATED_BODY()

public:
	APFCharacter();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;
	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;
	virtual void Landed(const FHitResult& Hit) override;

	/* -------------------------------- components ---------------------------- */
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Frontline|Camera")
	TObjectPtr<UCameraComponent> FirstPersonCamera;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Frontline|Camera")
	TObjectPtr<USkeletalMeshComponent> FirstPersonArms;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Frontline")
	TObjectPtr<UPFWeaponComponent> Weapon;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Frontline")
	TObjectPtr<UPFHealthComponent> Health;

	/* -------------------------------- intent -------------------------------- */
	UFUNCTION(BlueprintCallable, Category = "Frontline|Movement")
	void SetSprinting(bool bNewSprinting);

	UFUNCTION(BlueprintCallable, Category = "Frontline|Movement")
	void SetAiming(bool bNewAiming);

	UFUNCTION(BlueprintCallable, Category = "Frontline|Movement")
	void SetCrouching(bool bNewCrouching);

	UFUNCTION(BlueprintCallable, Category = "Frontline|Movement")
	void TrySlide();

	UFUNCTION(BlueprintCallable, Category = "Frontline|Combat")
	void StartFire();

	UFUNCTION(BlueprintCallable, Category = "Frontline|Combat")
	void StopFire();

	UFUNCTION(BlueprintCallable, Category = "Frontline|Combat")
	void ReloadWeapon();

	UFUNCTION(BlueprintCallable, Category = "Frontline|Combat")
	void EquipSlot(int32 Slot);

	/* -------------------------------- queries ------------------------------- */
	UFUNCTION(BlueprintPure, Category = "Frontline")
	bool IsAiming() const { return bAiming; }

	UFUNCTION(BlueprintPure, Category = "Frontline")
	bool IsSprinting() const { return bSprinting; }

	UFUNCTION(BlueprintPure, Category = "Frontline")
	bool IsSliding() const { return bSliding; }

	UFUNCTION(BlueprintPure, Category = "Frontline")
	bool IsAlive() const;

	/** Team for humans comes from the player state; bots carry it here. */
	UFUNCTION(BlueprintPure, Category = "Frontline")
	EPFTeam GetTeam() const;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	EPFTeam BotTeam = EPFTeam::None;

	UFUNCTION(BlueprintPure, Category = "Frontline")
	EPFStance GetStance() const;

	/** Current aim spread in degrees, used by the crosshair. */
	UFUNCTION(BlueprintPure, Category = "Frontline")
	float GetCrosshairSpread01() const;

	/** Called by the weapon component for the multicast FX pass. */
	void PlayShotEffects(const FVector& TraceStart, const FVector& ImpactPoint, const FVector& ImpactNormal, EPFHitZone Zone);

	/* ------------------------------ camera fx -------------------------------- */
	UFUNCTION(Client, Reliable)
	void ClientNotifyDamaged(float DamageAmount, const FVector_NetQuantize& FromLocation);

	UFUNCTION(Client, Reliable)
	void ClientNotifyHitConfirm(EPFHitZone Zone, float Damage, bool bLethal);

	UFUNCTION(Client, Reliable)
	void ClientSetViewTargetOnDeath();

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|FX")
	void BP_OnShotEffects(const FVector& TraceStart, const FVector& ImpactPoint, const FVector& ImpactNormal, EPFHitZone Zone);

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|FX")
	void BP_OnDamaged(float DamageAmount, const FVector& FromLocation);

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|FX")
	void BP_OnHitConfirm(EPFHitZone Zone, float Damage, bool bLethal);

protected:
	/* -------------------------------- server rpcs --------------------------- */
	UFUNCTION(Server, Reliable)
	void ServerSetSprinting(bool bNewSprinting);

	UFUNCTION(Server, Reliable)
	void ServerSetAiming(bool bNewAiming);

	UFUNCTION(Server, Reliable)
	void ServerSetCrouching(bool bNewCrouching);

	UFUNCTION(Server, Reliable)
	void ServerTrySlide();

	UFUNCTION()
	void HandleDeath(AActor* Victim, AController* Killer, EPFHitZone Zone);

	UFUNCTION()
	void OnRep_AimState();

	UFUNCTION()
	void OnRep_SprintState();

	void UpdateMovementSpeeds();
	void UpdateCamera(float DeltaSeconds);
	void EndSlide();

	APFPlayerState* GetPFPlayerState() const;

	/* -------------------------------- state -------------------------------- */
	UPROPERTY(ReplicatedUsing = OnRep_AimState, BlueprintReadOnly, Category = "Frontline")
	bool bAiming = false;

	UPROPERTY(ReplicatedUsing = OnRep_SprintState, BlueprintReadOnly, Category = "Frontline")
	bool bSprinting = false;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	bool bSliding = false;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Frontline")
	bool bCrouchRequested = false;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Camera")
	float DefaultFov = 90.f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Camera")
	float AimFov = 58.f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Camera")
	float ScopedFov = 30.f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Movement")
	float SlideSpeed = 760.f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Movement")
	float SlideDuration = 0.55f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Movement")
	float SlideCooldown = 1.1f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Movement")
	float FallDamageThreshold = 1150.f;

	UPROPERTY(EditDefaultsOnly, Category = "Frontline|Movement")
	float FallDamageScale = 9.f;

private:
	float AimBlend = 0.f;
	float LastSlideTime = -100.f;
	bool bWantsSprint = false;
	FTimerHandle SlideTimer;
	float AimRecoilPitch = 0.f;
	float AimRecoilYaw = 0.f;
};
